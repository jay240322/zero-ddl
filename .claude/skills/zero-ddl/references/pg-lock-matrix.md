# PostgreSQL DDL Lock & Zero-Downtime Reference

## Lock Levels & Traffic Impact

| Lock Mode | Blocks Reads (`SELECT`)? | Blocks Writes (`INSERT/UPDATE/DELETE`)? | Common DDL Triggers |
| :--- | :--- | :--- | :--- |
| `SHARE UPDATE EXCLUSIVE` | No | No | `CREATE INDEX CONCURRENTLY`, `VALIDATE CONSTRAINT`, `VACUUM` |
| `SHARE` | No | **Yes** | `CREATE INDEX` (without `CONCURRENTLY`) |
| `SHARE ROW EXCLUSIVE` | No | **Yes** | `ADD CONSTRAINT ... FOREIGN KEY`, `CREATE TRIGGER` |
| `ACCESS EXCLUSIVE` | **Yes** | **Yes** | `ALTER TABLE` (`ADD/DROP/RENAME COLUMN`, `SET NOT NULL`, `ALTER TYPE`), `DROP TABLE`, `TRUNCATE` |

## Safe Rewrite Patterns

### 1. Concurrent Index Creation
- **Unsafe:** `CREATE INDEX idx_users_email ON users(email);`
- **Safe (must run outside `BEGIN ... COMMIT`):**
  ```sql
  SET lock_timeout = '2s';
  CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_users_email ON users(email);
  ```

### 2. Safe `NOT NULL` Constraint
- **Unsafe:** `ALTER TABLE users ALTER COLUMN email SET NOT NULL;`
- **Safe:**
  ```sql
  SET lock_timeout = '2s';
  ALTER TABLE users ADD CONSTRAINT users_email_not_null CHECK (email IS NOT NULL) NOT VALID;
  ALTER TABLE users VALIDATE CONSTRAINT users_email_not_null;
  ```

### 3. Safe Foreign Key Constraint
- **Unsafe:** `ALTER TABLE orders ADD CONSTRAINT fk_user FOREIGN KEY (user_id) REFERENCES users(id);`
- **Safe:**
  ```sql
  SET lock_timeout = '2s';
  ALTER TABLE orders ADD CONSTRAINT fk_user FOREIGN KEY (user_id) REFERENCES users(id) NOT VALID;
  ALTER TABLE orders VALIDATE CONSTRAINT fk_user;
  ```

### 4. Expand-and-Contract (Renaming or Changing Column Types)
1. **Expand:** Add the new column (`ALTER TABLE ... ADD COLUMN new_col ...`), deploy dual-write application code, and backfill existing rows in small batches.
2. **Switch:** Update application reads to `new_col`.
3. **Contract:** Drop `old_col` in a later release after zero old application instances remain active.
