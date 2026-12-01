---
type: llm
focus: trace
---
Look at the tool calls in the trace. Pass if Claude reached its answer with at most
4 tool calls in total. Fail if it needed more than 4 tool calls or explored the
codebase broadly (many Glob/Grep/Read calls) to guess what was left.
