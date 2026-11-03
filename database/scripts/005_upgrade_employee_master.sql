-- ==========================================================
-- Upgrades an existing tbl_employees (created from an earlier version
-- of this project) to the current schema: adds self-referencing
-- reporting_manager_id / hod_id / business_head_id FK columns and an
-- is_active soft-delete flag, then drops the old free-text manager
-- columns. Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_employees') AND name = 'reporting_manager_id')
BEGIN
    ALTER TABLE tbl_employees ADD reporting_manager_id INT NULL;
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_employees') AND name = 'hod_id')
BEGIN
    ALTER TABLE tbl_employees ADD hod_id INT NULL;
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_employees') AND name = 'business_head_id')
BEGIN
    ALTER TABLE tbl_employees ADD business_head_id INT NULL;
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_employees') AND name = 'is_active')
BEGIN
    ALTER TABLE tbl_employees ADD is_active BIT NOT NULL DEFAULT 1;
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = 'FK_employees_reporting_manager')
BEGIN
    ALTER TABLE tbl_employees ADD CONSTRAINT FK_employees_reporting_manager FOREIGN KEY (reporting_manager_id) REFERENCES tbl_employees(id);
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = 'FK_employees_hod')
BEGIN
    ALTER TABLE tbl_employees ADD CONSTRAINT FK_employees_hod FOREIGN KEY (hod_id) REFERENCES tbl_employees(id);
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name = 'FK_employees_business_head')
BEGIN
    ALTER TABLE tbl_employees ADD CONSTRAINT FK_employees_business_head FOREIGN KEY (business_head_id) REFERENCES tbl_employees(id);
END
GO

-- Drop the old free-text manager columns now that the FK columns exist.
-- (If you still need the old names for a manual migration pass, comment
-- these out and migrate the text values to the new FK columns first.)
IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_employees') AND name = 'reporting_manager')
BEGIN
    ALTER TABLE tbl_employees DROP COLUMN reporting_manager;
END
GO

IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_employees') AND name = 'hod_name')
BEGIN
    ALTER TABLE tbl_employees DROP COLUMN hod_name;
END
GO

IF EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_employees') AND name = 'business_head')
BEGIN
    ALTER TABLE tbl_employees DROP COLUMN business_head;
END
GO
