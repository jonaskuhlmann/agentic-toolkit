// Strict JSON: standard JSON.parse semantics plus rejection of duplicate keys. Every read fails closed.
import { readFileSync } from "node:fs";

import { errorMessage } from "../../core/bin/shared/errors.ts";
import { InvalidRecord } from "./errors.ts";

export function parseJsonStrict(text: string): unknown {
  let index = 0;
  function fail(message: string): never {
    throw new SyntaxError(`${message} at position ${index}`);
  }
  const skip = () => {
    while (index < text.length && " \t\n\r".includes(text[index])) index += 1;
  };
  const parseString = (): string => {
    const start = index;
    index += 1;
    while (index < text.length && text[index] !== '"') {
      if (text[index] === "\\") index += 1;
      index += 1;
    }
    if (index >= text.length) fail("unterminated string");
    index += 1;
    return JSON.parse(text.slice(start, index));
  };
  const parseValue = (): unknown => {
    skip();
    const char = text[index];
    if (char === "{") {
      index += 1;
      const result: Record<string, unknown> = Object.create(null);
      const keys = new Set();
      skip();
      if (text[index] === "}") {
        index += 1;
        return { ...result };
      }
      for (;;) {
        skip();
        if (text[index] !== '"') fail("expected object key");
        const key = parseString();
        if (keys.has(key)) throw new InvalidRecord(`duplicate JSON key: ${key}`);
        keys.add(key);
        skip();
        if (text[index] !== ":") fail("expected ':'");
        index += 1;
        result[key] = parseValue();
        skip();
        if (text[index] === ",") {
          index += 1;
          continue;
        }
        if (text[index] === "}") {
          index += 1;
          return { ...result };
        }
        fail("expected ',' or '}'");
      }
    }
    if (char === "[") {
      index += 1;
      const result: unknown[] = [];
      skip();
      if (text[index] === "]") {
        index += 1;
        return result;
      }
      for (;;) {
        result.push(parseValue());
        skip();
        if (text[index] === ",") {
          index += 1;
          continue;
        }
        if (text[index] === "]") {
          index += 1;
          return result;
        }
        fail("expected ',' or ']'");
      }
    }
    if (char === '"') return parseString();
    const match = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(text.slice(index));
    if (!match) fail("unexpected token");
    index += match[0].length;
    return JSON.parse(match[0]);
  };
  const value = parseValue();
  skip();
  if (index !== text.length) fail("unexpected trailing content");
  return value;
}

export function readJsonFile(path: string, label: string): unknown {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path));
    return parseJsonStrict(text);
  } catch (error) {
    if (error instanceof InvalidRecord) throw error;
    throw new InvalidRecord(`cannot read ${label}: ${errorMessage(error)}`);
  }
}
