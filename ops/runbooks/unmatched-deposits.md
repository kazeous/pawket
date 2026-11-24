# Unmatched deposits

1. Preserve the row and liability state; do not delete, merge, or classify the funds as revenue.
2. Choose only the bounded mismatch reason supported by the evidence. Keep private notes free of full account numbers and transfer references.
3. Investigate using the bank system and internal fingerprints. Never ask an applicant to send credentials, OTPs, or full statements.
4. If a valid challenge can be established, use the normal reconciliation transaction. Otherwise maintain `refund_required` or `attention_required` until an evidenced manual resolution exists.
5. Record the owner, fresh-TOTP proof, request ID, masked evidence, decision, and UTC time. Verify liability and alert gauges after resolution.

## Sender name mismatch

`sender_name_mismatch` means the sender name on the bank statement did not match the verified creator or household-business
holder name. The transfer goes to `refund_required` with liability `pending`, and the challenge keeps its current state.

If a mistyped name was corrected and the transfer reconciled, the earlier unmatched row still exists for the same bank
transaction. Confirm the two records refer to the same transfer and resolve the earlier row through the evidenced manual
resolution process above. Do not send a second refund for that transaction.
