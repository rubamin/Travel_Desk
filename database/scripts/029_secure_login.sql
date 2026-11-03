-- ==========================================================
-- 029. Secure login.
--
--   tbl_employees.must_change_password - 1 = the employee must set their
--       own password before anything else opens (new account, admin
--       reset). Every existing row gets 1, so everyone sets a new
--       password at their next sign-in.
--   tbl_employees.password_changed_at  - moves forward on every password
--       change; sessions issued before it are rejected.
--   tbl_password_history - bcrypt hashes of replaced passwords (the
--       newest 3 are kept) so a recent password can't be reused.
--   tbl_password_otps    - forgot-password codes, stored only as a bcrypt
--       hash, valid 10 minutes, single use, max 5 wrong tries.
--
-- See backend/controllers/authController.js and
-- backend/utils/passwordService.js. Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.columns
    WHERE object_id = OBJECT_ID('tbl_employees') AND name = 'must_change_password'
)
BEGIN
    ALTER TABLE tbl_employees ADD must_change_password BIT NOT NULL
        CONSTRAINT DF_employees_must_change_password DEFAULT 1 WITH VALUES;
END
GO

IF NOT EXISTS (
    SELECT 1 FROM sys.columns
    WHERE object_id = OBJECT_ID('tbl_employees') AND name = 'password_changed_at'
)
BEGIN
    ALTER TABLE tbl_employees ADD password_changed_at DATETIME2(3) NULL;
END
GO

IF OBJECT_ID('tbl_password_history', 'U') IS NULL
BEGIN
    CREATE TABLE tbl_password_history (
        id INT IDENTITY(1,1) PRIMARY KEY,
        user_id INT NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        created_at DATETIME2(3) NOT NULL CONSTRAINT DF_password_history_created_at DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2(3) NOT NULL CONSTRAINT DF_password_history_updated_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_password_history_user FOREIGN KEY (user_id) REFERENCES tbl_employees(id)
    );

    CREATE INDEX IX_password_history_user ON tbl_password_history (user_id, created_at DESC);
END
GO

IF OBJECT_ID('tbl_password_otps', 'U') IS NULL
BEGIN
    CREATE TABLE tbl_password_otps (
        id INT IDENTITY(1,1) PRIMARY KEY,
        user_id INT NOT NULL,
        purpose VARCHAR(30) NOT NULL,
        otp_hash VARCHAR(255) NOT NULL,
        expires_at DATETIME2(3) NOT NULL,
        attempts INT NOT NULL CONSTRAINT DF_password_otps_attempts DEFAULT 0,
        used_at DATETIME2(3) NULL,
        created_at DATETIME2(3) NOT NULL CONSTRAINT DF_password_otps_created_at DEFAULT SYSUTCDATETIME(),
        updated_at DATETIME2(3) NOT NULL CONSTRAINT DF_password_otps_updated_at DEFAULT SYSUTCDATETIME(),
        CONSTRAINT FK_password_otps_user FOREIGN KEY (user_id) REFERENCES tbl_employees(id)
    );

    CREATE INDEX IX_password_otps_user ON tbl_password_otps (user_id, purpose, created_at DESC);
END
GO
