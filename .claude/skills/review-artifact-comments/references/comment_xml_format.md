# Comment XML Format

Comments are formatted as XML blocks for LLM consumption.

## Single Comment

```xml
<comment>
Author Name: The comment text here
</comment>
```

## With Block Context

```xml
<comment>
  | previous line
> | commented block (marked with >)
  | next line

Author Name: The comment text here
</comment>
```

## With Replies

```xml
<comment>
> | some code

Alice: This needs refactoring
  Bob: I agree, let's use a helper function
  Alice: Good idea
</comment>
```

## Resolved Comments

Resolved comments include `[RESOLVED]` tag:

```xml
<comment>
Alice [RESOLVED]: Fixed the typo
</comment>
```

## Local Disposition

Preserve supplied XML verbatim, including identifiers, context, authors, replies,
and any supplied `[RESOLVED]` tag; it is input, not a verified remote status.
For each comment record its artifact/location, accept | partially accept | decline | defer,
evidence and drafted response, exact authorized change (or none), and outstanding
items in local Markdown feedback or chat. No reply, resolution, deletion, or
recovery on a remote service is performed or claimed.
