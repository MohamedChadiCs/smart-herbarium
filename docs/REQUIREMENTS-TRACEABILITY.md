# Requirements traceability (against the Phase 0 analysis)

Status: **Done** (implemented and tested), **Partial** (implemented with gaps stated), **Not built**. "UI" = needs the frontend, which does not exist yet. Every item below is backend-only unless noted.

| Module | Status | Notes |
|---|---|---|
| 1 Authentication and users | Partial | Login, refresh rotation, logout, lockout, RBAC, user/role administration, activity via audit log. Not built: password reset (needs SMTP), self-registration, 2FA, profile editing endpoint |
| 2 Specimens | Done | Sectioned data, unique accession codes, search/filter/sort/paging, archive/restore, history, CSV export, photos, attachments. Not built: bulk CSV import, controlled-deletion workflow, UI |
| 3 QR and barcode | Done (backend) | QR + Code 128, regeneration, PDF labels single and batch, scan resolution, scan events, public view. Not built: browser camera scanner and label printing screens (UI); administrator preference between QR and barcode |
| 4 Taxonomy and verification | Done | Ranked tree, synonyms, identification workflow with review and full history. Not built: taxonomic reference management beyond a citation field |
| 5 Storage and inventory | Partial | Configurable hierarchy, capacity, transfers, history, unlocated report, inventory summary, missing/found. Not built: scan-to-verify inventory sessions |
| 6 Loans | Done | Request to return workflow, conflict prevention, overdue, configurable limits. Not built: policy editing UI |
| 7 Research projects | Done | Projects, membership (invitations, join requests), milestones, notes, documents, publications, exports, activity. Not built: owner transfer |
| 8 Observations | Done | Categories, review, comments, versioned history, attachments. Not built: image annotation |
| 9 GIS | Partial | Points, clusters, density, richness, regions, period comparison, coverage, distribution layers (observed only), coordinate protection and correction (via specimen update). Not built: map UI, boundary/tile layers, modelled distributions |
| 10 Analytics and reporting | Partial | Administrative and scientific indicators with empty states; 7 reports as CSV and PDF. Not built: Excel, saved/scheduled reports, charts (UI), research project report PDF |
| 11 Digital archive | Partial | Validated uploads, categories, authorised download. Not built: versioning, thumbnails, annotation, a cross-record archive browser |
| 12 Conservation | Done | Records, condition scale, rule-based alerts. No environmental monitoring is claimed or implemented |
| 13 Notifications | Partial | In-app, read state, categories, preferences, de-duplicated scheduled checks. Not built: e-mail delivery, announcements |
| 14 External integration | Partial | GBIF v2 name matching (read-only) and guarded linking; Darwin Core export. Not verified live; Catalogue of Life and World Flora Online not integrated directly |
| 6.1 Image identification | Not built (by decision) | See docs-integrations.md |
| 6.2 Duplicate detection | Done | Warnings only |
| 6.3 Query builder | Done (backend) | Saved/shared searches, export; no graphical UI |
| 6.4 Interoperability | Partial | Darwin Core export; archive not validated by GBIF tooling |
| 6.5 Offline field collection | Not built (by decision) | Needs a conflict-resolution design |
| Administration screens (institutions, settings) | Partial | Institutions, herbaria, users, roles, audit log APIs exist. A settings API (loan/inspection values) does not: values are edited in `system_settings` |
| Frontend (all 25 screens) | **Not built** | Blocked on the interface-language decision (English only, or French/Arabic with right-to-left layout) |
| Documentation deliverables | Partial | Provided: this document, architecture, ER diagram (generated), workflows, API reference (generated), permission matrix (generated), install/config/deploy, testing, developer guide, security, performance, limitations. Not provided: separate use-case diagram and per-use-case descriptions beyond the Phase 0 analysis and WORKFLOWS.md; end-user guide for a UI that does not exist |
