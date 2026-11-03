-- ==========================================
-- 18. EXPENSE CLAIM BILLS TABLE
-- ==========================================
-- Multiple bill files per line item — same file-picker + clipboard-
-- paste attachment pattern as tbl_attachments on the travel request.
-- ==========================================
USE travel_desk_db;
GO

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
GO

CREATE INDEX IX_expense_bills_item ON tbl_expense_claim_bills (item_id);
GO
