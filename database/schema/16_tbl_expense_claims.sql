-- ==========================================
-- 16. EXPENSE CLAIMS TABLE
-- ==========================================
USE travel_desk_db;
GO

CREATE TABLE tbl_expense_claims (
    claim_id INT IDENTITY(1,1) PRIMARY KEY,
    request_id INT NOT NULL,
    employee_id INT NOT NULL, -- FK -> tbl_employees(id), the traveler filing the claim
    -- total_claimed is a cached SUM(tbl_expense_claim_items.amount) for
    -- this claim, refreshed whenever items change (see
    -- backend/utils/expenseClaims.js: recalculateClaimTotal).
    total_claimed DECIMAL(10, 2) NOT NULL DEFAULT 0,
    status VARCHAR(30) NOT NULL DEFAULT 'Draft', -- Draft, Pending Manager, Pending Finance, Rejected, Settled
    submitted_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT GETDATE(),
    CONSTRAINT FK_expense_claims_request FOREIGN KEY (request_id) REFERENCES tbl_travel_requests(request_id),
    CONSTRAINT FK_expense_claims_employee FOREIGN KEY (employee_id) REFERENCES tbl_employees(id),
    CONSTRAINT CK_expense_claims_status CHECK (status IN ('Draft', 'Pending Manager', 'Pending Finance', 'Rejected', 'Settled'))
);
GO

CREATE INDEX IX_expense_claims_request ON tbl_expense_claims (request_id);
GO
