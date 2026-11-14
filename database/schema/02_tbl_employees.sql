-- ==========================================
-- 02. EMPLOYEE MASTER DATA TABLE (Directory & Login)
-- ==========================================
USE travel_desk_db;
GO

CREATE TABLE tbl_employees (
    id INT IDENTITY(1,1) PRIMARY KEY,
    employee_code VARCHAR(50) UNIQUE NOT NULL,
    employee_name VARCHAR(150) NOT NULL,
    official_email VARCHAR(150) UNIQUE NOT NULL,
    mobile_number VARCHAR(10) NULL, -- optional (034)
    designation VARCHAR(100) NOT NULL,
    grade VARCHAR(50) NOT NULL,
    department VARCHAR(100) NOT NULL,
    profit_center VARCHAR(100) NOT NULL,
    company_code VARCHAR(50) NOT NULL,
    plant_location VARCHAR(100) NOT NULL,
    -- Self-referencing FKs so the UI can render dropdowns of employees
    -- instead of free-typed manager names.
    reporting_manager_id INT NULL,
    hod_id INT NULL,
    business_head_id INT NULL,
    role VARCHAR(50) DEFAULT 'Employee', -- Employee, HOD, BusinessHead, HRAdmin, MainAdmin
    password VARCHAR(255) NOT NULL,
    -- Saved travel preferences / govt ID numbers — self-service via
    -- "My Profile", auto-fill the booking form's Step 3 fields (still
    -- overridable per request). MainAdmin can also edit these from
    -- Employee Master.
    frequent_flyer_number VARCHAR(100) NULL,
    passport_number VARCHAR(50) NULL,
    aadhaar_number VARCHAR(20) NULL,
    other_govt_id_type VARCHAR(50) NULL,
    other_govt_id_number VARCHAR(50) NULL,
    preferred_seat VARCHAR(50) NULL,
    preferred_meal VARCHAR(50) NULL,
    preferred_class VARCHAR(50) NULL DEFAULT 'Economy',
    -- Forgot/Reset Password: reset_token_hash stores a SHA-256 hash of
    -- the one-time token (the raw token is only ever emailed, never
    -- persisted); reset_token_expires enforces a short validity window.
    -- See backend/controllers/authController.js.
    reset_token_hash VARCHAR(255) NULL,
    reset_token_expires DATETIME NULL,
    -- Soft-delete flag. Employee Master "Delete" never hard-deletes a row
    -- (travel requests / approvals reference employees historically) —
    -- it just flips this to 0.
    is_active BIT NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT GETDATE(),
    CONSTRAINT FK_employees_reporting_manager FOREIGN KEY (reporting_manager_id) REFERENCES tbl_employees(id),
    CONSTRAINT FK_employees_hod FOREIGN KEY (hod_id) REFERENCES tbl_employees(id),
    CONSTRAINT FK_employees_business_head FOREIGN KEY (business_head_id) REFERENCES tbl_employees(id)
);
GO
