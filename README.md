<div align="center">

# 🦉 Night Watch — Real-Time Fraud Rule Engine & Ledger Service

**Deterministic, high-throughput banking event adjudication and ledger state engine built for Byte City Bank.**

[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Express](https://img.shields.io/badge/Express-4.x-000000?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com/)
[![Zod](https://img.shields.io/badge/Zod-Validation-3E67B1?style=for-the-badge&logo=zod&logoColor=white)](https://zod.dev/)
[![Render Live](https://img.shields.io/badge/Live_Demo-Render-46E3B7?style=for-the-badge&logo=render&logoColor=black)](https://night-watch-6dnp.onrender.com/health)

</div>

---

## ⚡ Overview

**Night Watch** is a low-latency, deterministic fraud rule engine and atomic ledger microservice engineered to adjudicate **15 distinct banking event types** per isolated `session_id` under strict operational constraints:

- **Zero External LLM Latency:** Natural-English fraud rules are compiled deterministically into an Abstract Syntax Tree (AST) in sub-millisecond time—even when rules are hot-swapped mid-session.
- **Out-of-Order & Duplicate Resilience:** Per-session sequence reordering buffers guarantee strict `seq` execution without mutex deadlocks, returning cached decisions for duplicates and `409` conflicts for payload mismatches or stale sequences.
- **Rush-Hour Concurrency Safety:** Per-session async mutex locks serialize ledger mutations, balance reservations, and Dhaka-hour (`Asia/Dhaka`) hold capacities without database round-trip overhead.
- **Sub-Second Determinism:** Built on an in-memory `Map<string, SessionState>` architecture to respond well within the 8-second SLA timeout.

---

## 🏗️ System Architecture

Every incoming `POST /decide` request passes through **five decoupled processing layers**:

1. **Validation & Canonical Cache (`src/validation/`)**  
   Strict Zod + `date-fns` schema enforcement, 0-byte/malformed JSON interception (`400`), and canonical payload hashing for idempotent duplicate replay.
2. **Sequence Reorder Buffer (`src/engine/reorderBuffer.ts`)**  
   Orders arriving events by `seq`. Out-of-order packets wait in `pendingBuffer` *outside* the session mutex using a `1500ms` (`gap_timeout_ms`) timer to prevent deadlocks and dropped-packet hangs.
3. **Deterministic English-to-AST Compiler (`src/rules/`)**  
   Parses condition-first or outcome-first natural-English rules, nested `all` / `any` / `not` boolean groups, strict JSON types, and Unicode NFC case-insensitive `contains_any` checks—gracefully compiling un-tabled concepts into missing-fact leaves instead of `422` errors.
4. **Session Mutex & 7-Step Ledger Pipeline (`src/engine/ledger.ts`)**  
   Executes freeze checks, liquidity validation, AST rule evaluation, Dhaka-hour `hold_capacity_per_hour` enforcement, automated freeze triggers, atomic balance reservations, `INTERNAL` transfer credits, and `ANALYST_VERDICT` settlements.
5. **Sliding-Window Feature Engine (`src/features/slidingWindow.ts`)**  
   Computes all **8 built-in facts** and **49 sliding-window `f.*` features** (including the 6 current-event-inclusive features) over `seq`-ordered history, projecting only the facts referenced by enabled rules into the response payload.

---

## 📂 Project Structure

```text
night-watch/
├── src/
│   ├── app.ts                        # Express bootstrap & middleware pipeline
│   ├── modules/
│   │   └── decide/
│   │       └── decide.controller.ts  # GET /health & POST /decide HTTP handlers
│   ├── validation/
│   │   └── validator.ts              # Strict Zod schemas & 400 error mapping
│   ├── engine/
│   │   ├── nightWatchEngine.ts       # Per-session state map & orchestration
│   │   ├── reorderBuffer.ts          # Seq ordering, gap timeout & 409 conflict checks
│   │   └── ledger.ts                 # Async mutex & 7-step atomic ledger pipeline
│   ├── rules/
│   │   ├── compiler.ts               # Natural-English to AST rule compiler
│   │   └── leafParser.ts             # Operator, type & Unicode NFC leaf evaluator
│   └── features/
│       └── slidingWindow.ts          # 8 built-in facts & 49 sliding-window features
├── package.json
└── tsconfig.json
