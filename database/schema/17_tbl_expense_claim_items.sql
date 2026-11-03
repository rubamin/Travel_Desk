-- ==========================================
-- 17. EXPENSE CLAIM ITEMS TABLE
-- ==========================================
USE travel_desk_db;
GO

CREATE TABLE tbl_expense_claim_items (
    item_id INT IDENTITY(1,1) PRIMARY KEY,
    claim_id INT NOT NULL,
    expense_type VARCHAR(50) NOT NULL, -- Taxi, Meals, Hotel, Misc, etc.
    description NVARCHAR(255) NULL,
    amount DECIMAL(10, 2) NOT NULL,
    created_at DATETIME NOT NULL DEFAULT GETDATE(),
    CONSTRAINT FK_expense_items_claim FOREIGN KEY (claim_id) REFERENCES tbl_expense_claims(claim_id)
);
GO

CREATE INDEX IX_expense_items_claim ON tbl_expense_claim_items (claim_id);
GO
