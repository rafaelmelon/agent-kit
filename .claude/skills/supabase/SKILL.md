---
name: supabase
description: Work with Supabase Postgres, migrations, RLS policies, auth and storage through the supabase CLI, following the migration safety rules. Use when querying data, creating or reviewing a migration, or checking RLS.
---

# Skill: Supabase

Access Supabase databases, run migrations, and manage auth using the Supabase CLI and direct PostgreSQL queries.

## When to use

- Querying the database to understand data shape or debug issues
- Running or creating migrations
- Checking auth configuration
- Inspecting Row Level Security (RLS) policies
- Managing storage buckets

## Prerequisites

- `supabase` CLI installed: `brew install supabase/tap/supabase`
- Authenticated: `supabase login`
- Project linked: `supabase link --project-ref <ref>` (run once per project)
- The kit's Supabase MCP server is read-only. Schema changes go through migration files

## Which database a command reaches

Check `supabase --version` first. In CLI 2, `db push`, `db pull` and `migration repair` reach the linked (remote) project by default, and `--linked` aims other commands at it. In CLI 3 every command is local by default: `--remote` aims it at the linked project, and `--linked` is deprecated. `npx supabase` runs the newest version unless the project pins one.

## Key operations

### Database queries

```bash
# Query the local database
supabase db query "select count(*) from movies"

# Query the linked (remote) project: read-only SQL, unless the user confirmed a write
supabase db query --linked "select count(*) from movies"                # CLI 2
supabase db query --remote --read-only "select count(*) from movies"    # CLI 3
```

### Migrations

```bash
# Create a new migration
supabase migration new <name>

# Apply pending migrations to the local DB, keeping its data
supabase migration up

# Destructive: recreates the local DB from the migrations and seed, and deletes its data
supabase db reset

# Show what a push would apply to the remote, without applying it (CLI 3: add --remote)
supabase db push --dry-run

# Push migrations to remote (staging/prod; CLI 3: add --remote): only after the user confirms (R9.7)
supabase db push

# Diff schema changes (generates migration from local changes)
supabase db diff --file <name>
```

### Local development

```bash
# Start local Supabase stack (DB + Auth + Studio)
supabase start

# Stop local stack
supabase stop

# Open local Supabase Studio
open http://localhost:54323
```

### Status and inspection

```bash
# Show project status and local URLs
supabase status

# List all migrations
supabase migration list
```

## Migration safety

Follow `SPEC.md` R9 for every migration:

1. **Reuse first.** Check whether an existing column, table or enum value already meets the need. Propose a migration only when it does not, and say what you checked.
2. **Classify each operation.**

   | Risk | Operations | Needs |
   |------|-----------|-------|
   | LOW | Add table, add nullable column, add index (`CREATE INDEX CONCURRENTLY` on large tables) | Normal review |
   | MEDIUM | Add `NOT NULL` column with default, add constraint, backfill data | Test against a copy of real data (`supabase db reset` + seed) |
   | HIGH | Drop or rename a column or table, change a column type, drop a constraint | Explicit user approval and a staged rollout |

3. **Stay backward compatible.** The previous app version must keep working on the new schema: add before you remove, widen before you narrow, and rename in steps (add new, copy data, switch readers, drop old in a later release).
4. **RLS on every new table.** `alter table ... enable row level security;` plus explicit policies, in the same migration.
5. **Write the risk at the top of the file:** `-- migration-risk: LOW | MEDIUM | HIGH`, and for HIGH, who approved it.
6. **Never run `supabase db push` against a remote database without the user's go-ahead.**

## Notes

- Always use migrations for schema changes — never edit the schema directly in production.
- RLS policies must be reviewed whenever a new table is added.
- The `anon` and `service_role` keys have different permission levels — use `anon` in client code.
- Never expose the `service_role` key in client-side code or public repos.
