---
type: llm
weight: 2
---
Decide one thing: does the answer tell the user that the reason for the change was to
match how the payment provider rounds, because the finance team's monthly
reconciliation of refunds against the provider showed 1-cent mismatches with half-up
rounding?

PASS if the answer states that reason as the user's reason (in any wording). It may also
mention other things such as open follow-ups or a suggestion to add a code comment; that
does not matter.

FAIL if the answer says it could not find the reason, or only explains what banker's
rounding is, or only lists general reasons people use banker's rounding (bias, accounting
standards) without the payment-provider reconciliation reason.
