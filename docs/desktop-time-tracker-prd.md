# VTT Desktop Time Tracker PRD

Status: Product requirements finalized. Implementation has not started. Updated: 25 November 2026.

VTT Desktop is a lightweight macOS time tracker for a person and their AI agents. It provides a familiar timer and daily history, allows several independent timers to run concurrently, and synchronizes directly with Vihais Time Tracker. Agents control their own timers through a documented machine interface. Existing Toggl and Clockify workflows can continue during adoption.

The central product distinction is between measured activity and approved time entries. Parallel agent activity remains visible without silently becoming customer charges. This PRD defines the agreed first release. The UI framework and integration mechanics require technical validation before implementation commitments. It does not authorize implementation or any time booking.

## Confirmed requirements

- A desktop application for macOS, with low CPU, memory, and background activity.
- The desktop tracker runs on the user's Mac and connects to hosted VTT.
- Direct synchronization with VTT, without requiring Toggl or Clockify as an intermediary.
- A Toggl-style desktop interface following the supplied references: compact task composer, project/client selection, timer controls, rounded history cards grouped by date, List/Calendar navigation, and an entry details editor.
- An optional worklog description for each individual entry, editable from entry details. It adds information about the work performed alongside the task title and any ticket reference.
- Multiple simultaneous timers, including a separate timer for each agent.
- Agent access through both CLI commands and MCP in the first release.
- A PRD before implementation. Use Rust for the timer service; evaluate Tauri for the UI, with a native macOS UI as the fallback.

## Confirmed product decisions

- Deployment: the desktop tracker runs on the Mac; VTT stays hosted. Local persistence allows tracking while VTT is unavailable.
- Existing sources: retain Toggl and Clockify imports. New desktop records go directly to VTT, with no outbound sync to Toggl or Clockify.
- Initial agent applications: Claude Desktop and Codex running locally on the Mac. Each main agent and subagent has an independent timer. Container and remote agent access is outside the first release.
- Agent interfaces: CLI and MCP are both required in the first release and share one timer service.
- Measured agent work: include reasoning and task-related tool execution, including builds/tests; pause while waiting for the user. Integrations must report these boundaries.
- Overlap review: preserve independent durations and show summed agent activity alongside elapsed coverage. The user selects the exact booking during review.
- Tracking authorization: grant revocable permission per project. Agents control their own sessions; billing approval and historical corrections remain separate.
- Booking workflow: daily review with one proposed new booking per project and day. Existing entries remain separately visible; approval binds the exact booking details and does not authorize changing existing entries.
- Metadata: project and client from VTT, task title, actor identity, optional worklog description, optional ticket reference, and optional agent task/chat reference. VTT must expose an explicit project-to-client mapping for the tracker. Each description belongs to one worklog, including when several entries share the same task or ticket.
- Interruptions: pause on Mac sleep and flag uncertain agent gaps for review. Existing bookings are not changed.
- Human idle detection: required in the first release, with a configurable threshold defaulting to 15 minutes. Pause human timers when the threshold is reached and ask the user how to handle the idle interval on return. Preserve the original measurement; agents are unaffected by human input inactivity.
- Booking timezone: configurable, initially `Asia/Seoul`. The user plans to move from Busan to Germany in February 2027 and will change the setting manually to `Europe/Berlin`. Earlier bookings retain their original timezone and dates.
- Precision: exact measured durations, with no automatic billing rounding. Preview cross-midnight daily allocations before approval.
- Desktop features: Toggl-style menu bar and window experience, compact active-timer/history window, entry details with a multiline note editor, daily review, configurable keyboard shortcut, manual entry proposals, optional launch at login, and day/week calendar timelines with drag editing and an explicit change preview.
- Human concurrency: timers remain independent. A separate switch-task action explicitly pauses or stops the selected human timer without affecting agents.
- Target machines: the user's M1 and M3 MacBooks, running user-reported macOS `27.0.1 (26A434)`. The first release is an Apple Silicon personal pilot on those two Macs.
- Resource targets: retain provisional limits of 80 MB background memory, 150 MB with the window open, and 0.5% of one CPU core during steady background tracking with up to 20 timers. Count all tracker processes, including MCP adapters, and benchmark both Macs before committing to the UI framework.
- Two-Mac use: share history and booking review through hosted VTT. Live timers stay on their originating Mac; remote control and timer handoff are outside the first release.
- Data protection: Keychain credentials, user-restricted local records, automatic backups, backup/restore, and JSON/CSV export. Additional application-level encryption of local records is not required. Never automatically delete unsynced records.
- Pilot success: one complete working day exercising human, agent, and subagent timers; CLI and MCP; calendar review/edit previews; offline recovery; shared history across both Macs; and exactly one entry per approved booking within the agreed resource targets. No delivery deadline was specified.

## Current VTT integration baseline

The repository contains a React/Vite frontend, a Fastify/TypeScript backend, Toggl, Clockify, and Tempo providers, and an existing Go CLI for authentication, summaries, and synchronization. The checked-in Prisma schema uses PostgreSQL; older README references to SQLite do not establish a supported local SQLite configuration.

`TimeEntry` currently stores source, external ID, a timestamp, duration in decimal hours, project, description, and optional start/end strings. It has no explicit running-session state, agent ownership, exact interval history, booking approval, or record revision. The manual creation endpoint accepts a single date and minute-resolution start/end times and requires the end to be later that day. It cannot represent the full proposed timer lifecycle without extension.

Provider synchronization currently upserts durations and metadata into existing records. The new desktop sync must use its own contract and must not inherit that overwrite behavior for approved billing records. No automatic migration, reclassification, consolidation, or rewriting of historical entries is part of this product rollout.

Repository references: [schema](../backend/prisma/schema.prisma), [entry validation](../backend/src/schemas/time-entry.schema.ts), [API](../backend/src/server.ts), [provider synchronization](../backend/src/providers/base.provider.ts), and [existing CLI](../cli/README.md).

## Users and core workflows

| User | Need | Successful outcome |
| --- | --- | --- |
| Person doing customer work | Start and stop tracking quickly | A durable measured session with an explicit project and description |
| Person coordinating agents | See overlapping work and its origin | Independent timers remain identifiable; billing totals are clear |
| AI agent | Control its timer without using the UI | Deterministic commands return stable IDs and structured results |
| Person reviewing time | Approve an exact booking period | VTT receives only the approved duration and metadata, once |

### Human tracking

The user enters a task title, selects a project or explicitly chooses unassigned, and starts a timer. An optional ticket reference identifies the related task; a separate entry note describes the work performed in this particular session. The user can write the note while tracking or after stopping. The menu bar shows the number of running timers and gives quick access to their controls. Pausing and resuming preserve the session's identity while recording separate active intervals. Stopping closes the session and presents its measured duration for review.

### Concurrent agents

The user grants revocable tracking permission per project. Each agent and subagent receives a distinct identity and session ownership. Agent A can start a timer while Agent B and the person continue working. Stopping Agent A changes only its own session. Neither starting another agent nor starting a human timer implicitly stops an existing timer.

Tracking integrations bracket actual work with start/pause/resume/stop calls. Agent duration includes reasoning and task-related tool execution, including builds/tests, and pauses while waiting for user input. Measuring wall time alone does not prove active reasoning or billable work; the product must not advertise inferred active time as exact active time.

### Offline use and recovery

Starting and stopping work succeeds even when VTT is unavailable. A durable local queue retains measurements and approved bookings. The user sees pending synchronization and can retry. Restarting the application recovers committed state without producing duplicate sessions or entries.

### Review and booking

Daily review proposes one new booking per project and day and separates raw session duration, previously booked entries, and the proposed new booking. It displays the exact date, timezone, duration, description, project, and overlap treatment. The user explicitly approves those details before a billing entry is created. Approval of tracking is separate from approval of booking. Existing entries are never merged or increased automatically to satisfy the daily grouping.

Each daily proposal expands into its contributing work entries, showing each entry's title, ticket, and individual note. Consolidating duration into a daily booking preserves those entry-level notes and their identities. The booking description is shown separately for approval; entry notes are never silently replaced by a generated summary or flattened into a single shared task note.

Manual entries follow the same proposal and approval workflow. Entering or editing a proposal does not itself create or change a billing record. A correction to an existing entry names its exact ID and presents the precise change for separate approval.

### Tracking across two Macs

Both Macs synchronize measured history and review state through hosted VTT. Actor, device, and session identities distinguish concurrent work. The desktop shows the freshness of remote history and does not imply that disconnected devices are up to date. Live sessions remain controlled by the local service on the Mac where they started; this release does not move or remotely control them.

## First release scope

The MVP includes the desktop timer, menu bar controls, concurrent sessions, local persistence, CLI and MCP interfaces, direct VTT synchronization, shared history across two Macs, daily review, manual entry proposals, human idle detection, and calendar timelines with reviewed drag edits.

| Requirement | Expected behavior |
| --- | --- |
| Independent timers | Start, pause, resume, stop, inspect, and list sessions by stable ID |
| Concurrent control | At least 20 simultaneous sessions operate correctly; no global current-timer assumption |
| Ownership | Agents can mutate only their authorized sessions; the person can manage all sessions |
| Task context | VTT project and client, explicit project/unassigned choice, task title, separate entry note, actor identity, optional ticket and agent task/chat references |
| Worklog description | Optional multiline text per entry, accessible from list/calendar details and CLI/MCP, preserved through sync and daily booking consolidation |
| Daily history | Group sessions by day with actor/project filters, status, duration, and sync state |
| Review | Show measured, pending, and approved amounts separately |
| Direct sync | Retry safely, report failures, and expose the resulting VTT entry ID |
| Local operation | Timers work without VTT, without an open window, and without internet access |
| Diagnostics | Report service health, pending queue size, authorization state, and protocol compatibility |
| Accessibility | Keyboard timer controls, visible focus, VoiceOver labels, and status beyond color alone |
| Human idle detection | Configurable 15-minute default; pause human timers and review the idle interval on return |
| Calendar | Day/week timelines with separate human/agent lanes, visible overlaps, and drag changes previewed before approval |
| Manual entries | Exact entry proposals with explicit booking approval |
| Quick access | Configurable global shortcut and optional launch at login |
| Shared history | Synchronize measurements and review state across both Macs through VTT |
| Backup and export | Automatic backups, backup/restore, and JSON/CSV export |

Goals, tags, rates, invoicing, automatic activity capture beyond human idle detection, automatic task descriptions, container/remote agents, live timer handoff between Macs, additional operating systems, Intel Mac support, and replacing external provider integrations are outside the MVP. The supplied Toggl screenshots define the visual direction and layout hierarchy. Controls for features outside the MVP do not need to be reproduced.

## Desktop experience

Use the supplied Toggl desktop references as the visual direction: a light, uncluttered window, muted surfaces, rounded day cards, purple accents, a prominent timer action, and List/Calendar navigation. The main window has a compact task composer at the top, an active-timer section beneath it, and history grouped by date with labeled daily totals. Each active row shows task title, project/client, actor, elapsed time, and its own pause/resume/stop controls. Selecting a row opens an anchored details popover or side panel; starting a new timer leaves other rows running. Adapt this layout to simultaneous timers while preserving its compact appearance.

### Entry details and work notes

The entry details editor keeps task identity and the description of this particular piece of work separate, following the ticket-plus-description workflow shown in the supplied Tempo reference.

| Field | Purpose |
| --- | --- |
| Task title | Short label for the activity, such as “Basis-Rollout” |
| Ticket reference | Optional ticket key/link, such as `WEKA-343`; distinct from the task title and note |
| Description (optional) | Multiline text that adds details about the work performed in this entry, such as “Transferred the Elementor kit and templates” |
| Project and client | VTT project/client assignment |
| Date and timing | Work date, start/end, exact duration, and booking timezone |

Show the field in entry details below task/project information, labeled “Description” and marked optional. The field supports line breaks, Unicode text, and full-text editing without truncating the stored content. A blank worklog description is valid when starting or stopping a timer, saving a manual entry proposal, syncing, or approving a booking. List rows show an indicator when a description is present. Opening details from the list or calendar reveals the full text.

Notes belong to a stable work-entry/session ID. Two entries for the same ticket or title can have different notes, and editing one does not change the others. Grouped history rows expand into their individual entries so the user can select the exact entry to annotate. Resuming a paused session retains its note. Continuing a stopped task creates a new linked session with a fresh empty note while retaining the selected task/project/ticket context.

Add or update notes on running, paused, and completed unbooked sessions without changing their duration or timer state. Save commits the explicit note change; Cancel leaves the saved note unchanged. Edits to an already booked record use the existing exact-change preview and approval workflow, identifying the affected entry. Save does not grant authority to change another record or its booked time.

Notes are available on native desktop entries, manual entries, and imported entries. For imported entries, store a VTT-owned annotation linked to the entry's stable identity; adding it does not rewrite the provider's title/description or send a change back to Toggl, Clockify, or Tempo. Provider refreshes must preserve the annotation.

### Calendar and quick controls

A configurable keyboard shortcut opens the tracker or its quick controls. An explicit switch-task action identifies the human timer to pause or stop before starting another; it never changes other timers implicitly.

List and calendar views use the same records. The calendar supports day and week timelines, separates human and agent activity into actor lanes, displays overlaps, and opens session/review details. Dragging a session creates a proposal showing its identity and original/proposed dates, start/end instants, timezone, and duration. Nothing persists until the user applies that exact change. Preserve the original measured intervals and append the correction to the audit history. A changed proposal invalidates any earlier booking approval; booked-entry changes require approval identifying the existing entry. Conflicts refresh the preview instead of overwriting another device's changes.

The menu bar shows a concise indicator such as “3 running,” with a menu listing all active sessions. A full window is not needed to stop or inspect a timer. Closing the window leaves tracking running. Explicitly quitting the UI explains whether the tracking service continues; stopping the service warns about active sessions and requires a deliberate choice. Login startup is opt-in.

Today’s summary must label its meaning. Raw agent-hours, human-hours, elapsed coverage, and approved billing hours are different measures. For example, two agents each running for 30 minutes produce 60 agent-minutes and 30 minutes of elapsed coverage. The app must not collapse them into a single unlabeled total or choose a billing interpretation silently.

A completed session shows review status and synchronization status independently. A failure to sync does not look like a failure to stop. Historical entries open in a details view; editing or deleting a booked record requires approval identifying the record and exact change.

## Timer correctness and record integrity

Sessions follow `running → paused → running → stopped`; stopping a paused session is valid. A stopped session is terminal. “Continue this task” creates a new linked session, preserving the previous measurement. State transitions are transactional and revision checked so simultaneous UI and agent commands cannot lose updates.

Durations use integer units, proposed as milliseconds, and the sum of active intervals. Display formatting never changes stored measurements. Book exact durations without automatic billing rounding. UTC instants and the explicitly selected IANA booking timezone preserve meaning across timezone changes and daylight saving transitions. The configurable billing timezone starts as `Asia/Seoul`; changing it to `Europe/Berlin` or another zone requires an explicit settings action and does not rewrite historical bookings. Cross-midnight sessions remain intact; daily review previews their allocation in the selected booking timezone before approval. Local display timezone and billing timezone remain distinguishable.

While a process is alive, elapsed measurement uses a monotonic clock. Persisted wall-clock anchors support recovery but cannot prove what happened while the service was absent. Pause timers during Mac sleep; restart, clock changes, and agent disconnection create explicit recovery states where necessary. Mark uncertain downtime for review without silently booking it.

Human idle detection uses a configurable threshold defaulting to 15 minutes and applies only to human timers. At the threshold, pause those timers and retain the detected idle interval for review. On return, ask whether and how that interval should count; never silently trim previously measured time or modify an approved booking. Do not use keyboard or mouse inactivity to pause agent work.

Agents provide a heartbeat or use a wrapper that supervises their process. A lost heartbeat marks a session stale and identifies the last confirmed activity; it must not silently assume an end time or add indefinite billable time. Resolving an uncertain period preserves the original measurement and records the user's approved decision.

Raw events are preserved with actor, timestamps, and revisions. Corrections are appended with an audit record. Previously approved periods and descriptions remain intact unless the user explicitly authorizes an exact correction. No automatic merging, overlap deductions, historical redistribution, backdating, or cross-source deduplication changes existing billing records.

## Agent interface proposal

The following command names illustrate the contract; they do not decide whether to extend the existing Go CLI or add a Rust executable.

```text
vtt timer start --actor agent-a --task task-123 --project project-id \
  --title "Implement ticket ABC-123" --note "Investigate the failing login flow" \
  --request-id unique-request --json
vtt timer note set <session-id> --note "Fixed login validation and checked the tests" \
  --expected-revision 1 --request-id unique-note-request --json
vtt timer pause <session-id> --expected-revision 2 --request-id unique-pause-request --json
vtt timer resume <session-id> --expected-revision 3 --request-id unique-resume-request --json
vtt timer stop <session-id> --expected-revision 4 --request-id unique-stop-request --json
vtt timer status <session-id> --json
vtt timer list --actor agent-a --json
vtt doctor --json
```

Each mutation has an idempotency key: retrying the same request returns the same result, while reusing a key with a different payload fails. Responses include protocol version, session ID, state, revision, measured duration, UTC timestamp, and pending sync status. Errors have stable machine codes for validation, authorization, unavailable service, revision conflict, and invalid transition. JSON goes to stdout; diagnostics go to stderr. Commands terminate without interactive prompts when called by agents and return an actionable approval-required error when permission is missing.

CLI and MCP accept separate task-title, ticket-reference, and entry-note fields. Agents can create/read notes and explicitly update notes on their own authorized unbooked sessions. Note updates use the same revision and idempotency rules as other mutations; they do not stop a timer or book time. Status/details responses expose the full note. Agents cannot silently change booked descriptions or notes under tracking permission.

Agent identity is authenticated through issued capabilities, not trusted from the `--actor` argument. Credentials scope permitted actors/projects/tasks and session operations. Agents receive no general billing-write or historical-edit permission. Tracking permission must be explicit and revocable; permission checks happen on every mutation, including a resumed session.

MCP exposes `timer_start`, `timer_note_set`, `timer_pause`, `timer_resume`, `timer_stop`, `timer_status`, and `timer_list` over the same service contract. It adds no independent timer state or billing authority. A local stdio adapter is the proposed starting point; each agent client may launch an adapter, but all adapters connect to one timer service. Stdio is a standard MCP transport in which the client launches the server subprocess and exchanges protocol messages over stdin/stdout. See the [MCP transport specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports).

## Architecture proposal

```text
Desktop UI     CLI     MCP adapters
     \          |          /
       One local Rust timer service
          |                 |
   SQLite event store   Durable sync queue
                            |
                      VTT backend API
                            |
                   Existing VTT database
```

A single local service owns session state, SQLite transactions, permissions, and the sync queue. The desktop UI is a client. CLI and MCP work while the window is closed and do not start a separate persistent tracker for every agent. Startup must detect an existing service and never create a duplicate writer. The service can run under a macOS user service manager; exact packaging remains a design decision.

Rust is the agreed timer-service language. Tauri 2 with a small React UI is the candidate to evaluate because it can reuse frontend expertise and uses the operating system's WebView. On macOS that is WKWebView; UI rendering still involves WebView processes, which must be counted in memory measurements. This is an architectural reason to evaluate Tauri, not evidence that the application already meets its resource budget. See [Tauri's process model](https://v2.tauri.app/concept/process-model/).

A native macOS UI is the agreed fallback if a Tauri prototype fails the resource targets. When architecture evaluation is authorized, compare the timer service alone and candidate shell on both the M1 and M3 Macs before committing to the UI framework. CLI implementation language and packaging remain technical decisions; both CLI and MCP use the same Rust timer service.

VTT retains its existing hosted backend and database. The Mac runs the desktop tracker and timer service; hosting Node, PostgreSQL, or a Docker VM locally is outside the first release. A SQLite or Rust rewrite of VTT is outside this scope.

## VTT synchronization contract

Measurements and approved bookings use separate server models or explicitly separated storage and reporting paths. Automatically syncing a measurement must never make it appear in existing billable summaries. If VTT lacks that separation, retain measurements locally until the new server contract is available.

The local service is authoritative for its raw session events; VTT is authoritative for accepted booking records and their IDs. Each sync operation carries a globally unique operation ID, device/session identity, payload, and expected revision where relevant. The server stores the accepted result transactionally before acknowledging it. Lost responses and retries return that result rather than creating duplicates.

The queue persists through restart, retries with bounded backoff, and surfaces authentication and validation failures. Sync runs after meaningful changes rather than every displayed timer tick. The service never writes directly to VTT's database. Credentials are stored in macOS Keychain; local IPC is restricted to the current user and authenticated/scoped clients. Local services bind only to local interfaces if HTTP is used; hosted connections require HTTPS.

Concurrent edits do not use last-write-wins for billing. A conflicting revision shows both versions and requires explicit resolution. Approved bookings carry an approval snapshot binding exact duration, date/period, timezone, project, and description. A changed payload invalidates that approval. Creation receipts show entry ID, date, duration, and operation type. Edits and deletions require separate approval naming the affected entry.

Store task title, ticket reference, and entry note as distinct values in the local and VTT models. Preserve existing `TimeEntry.description` values during rollout; do not reinterpret or overwrite historical descriptions automatically. The schema/mapping design must keep legacy descriptions available alongside the new note field. Sync full note text and note revisions between Macs, preserving line breaks and entry identity. Concurrent note edits show both versions for resolution rather than overwriting one silently. Approval snapshots bind the displayed booking description and the versions of contributing entry notes; changing them requires renewed approval before booking.

Shared review is coordinated on VTT with revisions and session-allocation identities, so approving the same measured work from both Macs cannot create two bookings. Operation IDs alone are insufficient when two devices create different requests for the same work. Pending offline approvals carry the reviewed allocation/version; on reconnect, any changed or already-booked allocation requires a refreshed review, never an automatic deduction or rewrite. Show existing bookings separately and retain the original approved details.

The conceptual data model adds device/actor identity, session identity and revision, active intervals, tracking grants, approval snapshots, session allocations, sync operations, and links to VTT entries. VTT supplies the project/client catalog with an explicit relationship and stable identities; current project strings must not be silently mapped by fuzzy matching. Existing decimal-hour fields can receive a derived approved duration while exact measurement remains available in the new model.

## Local data protection and recovery

Store credentials in macOS Keychain and restrict local databases, backups, logs, and IPC to the user's account. Do not include credentials in exports, diagnostic logs, or backup files. Additional application-level encryption of the local records is outside the agreed first-release requirements.

Provide automatic consistent backups and a backup/restore function, plus JSON/CSV export of records. Include task titles, ticket references, full multiline entry notes, and their entry links in backups and exports. Backup location, cadence, and retention are configurable and visible to the user; their implementation defaults belong in the architecture design. Backup failures appear in diagnostics. Never automatically delete unsynced measurements or queued operations, and never use backup retention to prune live billing history.

Restoring preserves stable IDs and audit events. Before replaying queued operations, reconcile them with VTT so a backup cannot recreate an accepted booking or silently overwrite newer data. Restore conflicts require review. The recovery procedure includes the local store, queue, and server synchronization state.

## Proposed resource and reliability targets

These are provisional acceptance targets, not measured results. Benchmark on the user's M1 and M3 MacBooks with user-reported macOS `27.0.1 (26A434)`. Record each machine's RAM and actual OS/build during measurement. Support for other macOS versions and Intel Macs is outside the personal pilot. Benchmark results must be reviewed before committing to the UI framework; do not silently redefine a target to count fewer processes.

| Metric | Proposed target |
| --- | --- |
| Timer service memory | At most 30 MB resident memory with 20 active timers |
| Tracker with window closed | At most 80 MB total across service, remaining app processes, and active MCP adapters |
| Tracker with window open | At most 150 MB total including service, attributable WebView processes, and active MCP adapters |
| Background CPU | At most 0.5% of one core averaged over 10 minutes, with 20 timers and no sync backlog |
| Local command latency | p95 below 200 ms for warm start/stop/status operations |
| Window startup | Interactive within 2 seconds on the agreed baseline Mac |
| Local timer accuracy | Within 1 second over an uninterrupted 8-hour measurement |
| Durable operations | A successful mutation is recoverable after immediate forced termination |
| Sync integrity | No duplicate booking from retries, reconnects, or application restart |

Benchmarks use release builds and report hardware, OS, all included tracker processes, timer count, UI state, and sync workload. Hosted VTT resource use is separate from the Mac tracker budget.

Background scheduling is event driven: no database write or network call every second, no animations in hidden windows, and bounded logs. Queue growth must be observable, with no silent loss of unsynced data. Visible elapsed counters can refresh once per second. Backups and exports use bounded work and do not block timer control; report resource use during these workloads separately from the steady background target.

## Acceptance scenarios

1. Start a human timer and two agent timers. Stop one agent. The other two continue with correct identities and durations.
2. Two clients simultaneously mutate one session. One valid transition commits; the other gets a revision conflict. No interval is duplicated or lost.
3. Retry a start or stop after a response is lost. The original session and result are returned.
4. Stop work while VTT is offline, restart the service, and reconnect. The pending operation survives and synchronizes once.
5. Close the desktop window and control a timer through the CLI. Tracking continues with one service instance.
6. Kill an agent, sleep/wake the Mac, and restart the timer service. Uncertain periods are identifiable and are not silently booked.
7. Track across midnight, daylight saving changes, and a system clock adjustment. Exact intervals survive; booking allocations require the approved timezone and period.
8. An agent tries to stop another actor's timer or modify a historical entry. The service denies the request.
9. Review two overlapping 30-minute agent sessions. Raw activity shows 60 agent-minutes and 30 minutes of coverage; booking follows the explicitly selected policy.
10. Approve a new booking, lose the sync response, and retry. VTT contains exactly one entry, and the receipt identifies it.
11. Encounter an existing booked entry for the period. Display that entry separately from the proposed new amount; do not increase, subtract, or replace it automatically.
12. Existing Toggl and Clockify records retain their IDs, durations, descriptions, and source classifications after adopting desktop tracking.
13. Exercise independent main-agent and subagent timers through both CLI and MCP in Claude Desktop and Codex. Waiting for user input pauses measurement; reasoning and task tools are included.
14. Exceed the configured human idle threshold while an agent works. Human timers pause and the user reviews the idle interval on return; agent timers continue.
15. Change the billing timezone from Asia/Seoul to Europe/Berlin. New review uses the selected setting; earlier bookings retain their exact dates and timezone.
16. Drag a calendar session. Cancel leaves records unchanged; apply records the reviewed correction and preserves the raw intervals. A booked-record change requires its exact separate approval.
17. Track on both Macs and review shared history. The same measured session cannot be booked twice through independent requests; disconnected history is labeled as stale or pending.
18. Create an automatic backup, restore it after a booking has already synchronized, and reconnect. No duplicate entry or historical overwrite occurs; any conflict is shown for review.
19. Complete one working day using human, agent, and subagent timers, both interfaces, calendar review/edit previews, offline recovery, and shared history. Every approved booking is stored exactly once and the tracker meets the agreed resource targets on both Macs.
20. Create two work entries for the same ticket with different multiline notes. Open each from list and calendar views, save a note on one, and cancel an edit on the other. Titles, ticket links, durations, and the other entry's note remain unchanged.
21. Add a note offline, restart, synchronize to VTT, and open it on the other Mac. Full text and line breaks survive. A conflicting note edit requires resolution. Backup/restore and JSON/CSV export preserve the note and its entry identity.
22. Approve a daily booking from several sessions with different notes. Review displays every source note and the proposed booking description separately; consolidation retains the individual notes. A later change to a booked note or description requires exact-entry approval.
23. Through CLI and MCP, an agent creates and updates a note on its own unbooked session without changing timer state or duration. Attempts to change another actor's note or a booked record are denied without the required authority.
24. Add a VTT note to an imported work entry, then refresh its provider. The note remains attached to the same entry, the original provider description is preserved, and no outbound provider change is sent.
25. Leave the worklog description blank on a timed entry and a manual entry. Both can be saved, synced, and included in daily review and booking approval.

## Delivery gates when implementation is authorized

| Gate | Deliverable | Exit condition |
| --- | --- | --- |
| Product requirements | Agreed first-release requirements in this PRD | Complete; no implementation authorization implied |
| Architecture evaluation | Timer persistence design/prototype, agent-client validation, and shell resource measurements | Framework accepted after benchmarks on both Macs; active-work boundaries and idle detection are feasible |
| Timer and agent foundation | Concurrent sessions, project permissions, recovery, CLI, and MCP | Correctness and isolation scenarios pass in both target agent applications |
| Desktop workflow | Toggl-style menu bar/window, task composer, entry details with work notes, manual proposals, active sessions, calendar drag previews, idle detection, and daily review | Human and agent flows usable on both Macs |
| VTT integration | Project/client catalog, separate title/ticket/note fields, shared measurements/review, approved booking, queue, and conflict handling | Cross-device sync, note preservation, and historical-integrity scenarios pass |
| Personal pilot | Installable app for both Macs, automatic backups, recovery/update guidance, and resource report | Accepted full-working-day scenario passes without unintended bookings |

The first release is a personal pilot, with documented installation and update steps on both Macs. Public distribution and its signing/notarization work are a later scope decision. Service updates must preserve sessions and queues and avoid duplicate background services. No delivery deadline was specified; an implementation estimate follows architecture evaluation.

## Technical validation before implementation commitments

| Topic | Required validation |
| --- | --- |
| UI framework | Benchmark Tauri on both Macs; use a native macOS UI if targets are missed |
| Agent integration | Verify CLI/MCP configuration and reported work/wait boundaries in Claude Desktop and Codex; define supervision and heartbeat behavior |
| macOS behavior | Validate idle detection, sleep/wake, shortcuts, and background service lifecycle on the reported OS |
| VTT changes | Design separate title/ticket/note fields and legacy description mapping, measurements, project/client identities, shared review revisions, booking allocations, and idempotent sync without changing existing billing history |
| Persistence and recovery | Choose exact integer units, event schema, IPC, backup defaults, and restore reconciliation |
| Packaging | Decide how the existing Go CLI and Rust timer client/service are packaged and updated |

Product scope and billing semantics are settled by the user's answers. Record the remaining technical choices in an architecture decision and obtain authorization for the next work phase before starting implementation. No commits, deployment, tracker operations, or time bookings are part of this PRD task.
