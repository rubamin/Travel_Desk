-- ==========================================================
-- Adds advance_amount to tbl_travel_requests, and creates
-- tbl_expense_claims, tbl_expense_claim_items, tbl_expense_claim_bills,
-- tbl_settlements if they don't already exist. Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

IF NOT EXISTS (SELECT 1 FROM sys.columns WHERE object_id = OBJECT_ID('tbl_travel_requests') AND name = 'advance_amount')
BEGIN
    ALTER TABLE tbl_travel_requests ADD advance_amount DECIMAL(10, 2) NULL;
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'tbl_expense_claims')
BEGIN
    CREATE TABLE tbl_expense_claims (
        claim_id INT IDENTITY(1,1) PRIMARY KEY,
        request_id INT NOT NULL,
        employee_id INT NOT NULL,
        total_claimed DECIMAL(10, 2) NOT NULL DEFAULT 0,
        status VARCHAR(30) NOT NULL DEFAULT 'Draft',
        submitted_at DATETIME NULL,
        created_at DATETIME NOT NULL DEFAULT GETDATE(),
        CONSTRAINT FK_expense_claims_request FOREIGN KEY (request_id) REFERENCES tbl_travel_requests(request_id),
        CONSTRAINT FK_expense_claims_employee FOREIGN KEY (employee_id) REFERENCES tbl_employees(id),
        CONSTRAINT CK_expense_claims_status CHECK (status IN ('Draft', 'Pending Manager', 'Pending Finance', 'Rejected', 'Settled'))
    );
    CREATE INDEX IX_expense_claims_request ON tbl_expense_claims (request_id);
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'tbl_expense_claim_items')
BEGIN
    CREATE TABLE tbl_expense_claim_items (
        item_id INT IDENTITY(1,1) PRIMARY KEY,
        claim_id INT NOT NULL,
        expense_type VARCHAR(50) NOT NULL,
        description NVARCHAR(255) NULL,
        amount DECIMAL(10, 2) NOT NULL,
        created_at DATETIME NOT NULL DEFAULT GETDATE(),
        CONSTRAINT FK_expense_items_claim FOREIGN KEY (claim_id) REFERENCES tbl_expense_claims(claim_id)
    );
    CREATE INDEX IX_expense_items_claim ON tbl_expense_claim_items (claim_id);
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'tbl_expense_claim_bills')
BEGIN
    CREATE TABLE tbl_expense_claim_bills (
        bill_id INT IDENTITY(1,1) PRIMARY KEY,
        item_id INT NOT NULL,
        file_path VARCHAR(255) NOT NULL,
        original_name VARCHAR(255) NULL,
        mime_type VARCHAR(100) NULL,
        file_size_bytes INT NULL,
        uploaded_by_user_id INT NULL,
        is_paste_screenshot BIT NOT NULL DEFAULT 0,
        uploaded_at DATETIME NOT NULL DEFAULT GETDATE(),
        CONSTRAINT FK_expense_bills_item FOREIGN KEY (item_id) REFERENCES tbl_expense_claim_items(item_id),
        CONSTRAINT FK_expense_bills_uploaded_by FOREIGN KEY (uploaded_by_user_id) REFERENCES tbl_employees(id)
    );
    CREATE INDEX IX_expense_bills_item ON tbl_expense_claim_bills (item_id);
END
GO

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'tbl_settlements')
BEGIN
    CREATE TABLE tbl_settlements (
        settlement_id INT IDENTITY(1,1) PRIMARY KEY,
        claim_id INT NOT NULL,
        approved_amount DECIMAL(10, 2) NOT NULL,
        reimbursement_amount DECIMAL(10, 2) NOT NULL,
        advance_adjusted DECIMAL(10, 2) NOT NULL DEFAULT 0,
        finance_approved_by_user_id INT NOT NULL,
        settled_at DATETIME NOT NULL DEFAULT GETDATE(),
        status VARCHAR(30) NOT NULL DEFAULT 'Settled',
        CONSTRAINT FK_settlements_claim FOREIGN KEY (claim_id) REFERENCES tbl_expense_claims(claim_id),
        CONSTRAINT FK_settlements_finance_approver FOREIGN KEY (finance_approved_by_user_id) REFERENCES tbl_employees(id),
        CONSTRAINT UQ_settlements_claim UNIQUE (claim_id)
    );
END
GO
