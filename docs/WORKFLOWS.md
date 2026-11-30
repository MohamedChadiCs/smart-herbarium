# Critical workflows

## Identification
```mermaid
flowchart TD
  A[Anyone with identification:propose proposes an accepted taxon] --> B[Status: proposed]
  B --> C{Reviewer with identification:review, not the proposer}
  C -->|approve| D[Previous current identification becomes superseded; new one is current; history kept]
  C -->|reject, comment required| E[Status: rejected]
```

## Loan
```mermaid
flowchart TD
  R[Borrower requests specimens] --> Q[requested]
  Q -->|reviewer approves, due date within policy| AP[approved: specimens reserved, DB blocks double booking]
  Q -->|reviewer rejects| RJ[rejected]
  AP -->|technician dispatches| DS[dispatched: specimen on loan, shelf location closed]
  AP -->|cancel| CX[cancelled: reservation released]
  DS -->|technician records return and condition| RT[returned: location restored, inspection recorded, alerts if worse]
  DS -->|due date passes| OD[overdue flag derived; notifications once per day]
```

## QR scan
```mermaid
flowchart TD
  S[Scan] --> V{Authenticated?}
  V -->|no| P[Public projection if the record is public and active, else generic not-valid]
  V -->|yes| L[Resolve code, check access] --> E[Record scan event] --> D[Specimen summary; actions only per permission]
```

## Storage transfer
```mermaid
flowchart TD
  T[Request transfer] --> L1[Lock unit then specimen] --> C{Active, not on loan, same herbarium, unit active, capacity free?}
  C -->|no| X[Reject, nothing changes]
  C -->|yes| M[Close current location, open new, write movement + audit in one transaction]
```
