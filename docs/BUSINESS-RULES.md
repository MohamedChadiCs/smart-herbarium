# Business rules and where they are enforced

DB = database constraint or trigger (cannot be bypassed by application bugs). SVC = service layer. Tests are in `backend/tests`.

| Rule | Enforced |
|---|---|
| Accession codes are unique, sequence locked per (prefix, year), never reused | DB unique + locked counter row |
| One active QR and one barcode per specimen; QR values unique per scheme | DB partial unique indexes |
| A QR never contains record data and is revocable | SVC (random code); integrity check `qr-code-format` |
| Identification history is never overwritten or deleted | DB trigger |
| Only one current (approved) identification per specimen | DB partial unique index |
| Reviewer differs from proposer | DB check + SVC |
| Only holders of `identification:review` approve | SVC (route permission) |
| One current storage location per specimen | DB partial unique index |
| Storage capacity is never exceeded, even concurrently | SVC with row lock on the unit |
| Specimens move only within their own herbarium; not while on loan; not when archived | SVC |
| A specimen cannot be on two active loans | DB partial unique index |
| Loan period and size follow configurable policy; reviewers cannot approve their own requests | SVC |
| Specimens on loan cannot be archived, moved or marked missing | SVC |
| Specimens are archived, never deleted; archived records are read-only | SVC; FK RESTRICT |
| Visibility/restriction changes need `specimen:publish` | SVC |
| Restricted or generalised coordinates never appear in maps, aggregates, public pages or exports | one shared policy + SQL projection |
| Audit log is append-only and written in the same transaction as the change | DB trigger + SVC |
| One owner per project; owner cannot leave or be removed | DB partial unique index + SVC |
| Project data is visible to active members only; administrators manage membership but cannot read contents | SVC |
| Observations by students must belong to a project; no self-review; verified observations are frozen; edits keep history | SVC; DB trigger on revisions |
| Duplicate detection only warns; decisions are recorded; nothing is merged or deleted | SVC |
| External taxonomy never overwrites local records | SVC |
| Every route authenticates and names a permission (reviewed allow-list) | automated route test |
