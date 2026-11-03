-- ==========================================
-- 19. SETTLEMENTS TABLE
-- ==========================================
-- One row per claim, created when Finance approves it.
-- ==========================================
USE travel_desk_db;
GO

CREATE TABLE tbl_settlements (
    settlement_id INT IDENTITY(1,1) PRIMARY KEY,
    claim_id INT NOT NULL,
    approved_amount DECIMAL(10, 2) NOT NULL,
    reimbursement_amount DECIMAL(10, 2) NOT NULL, -- additional amount owed TO the employee
    advance_adjusted DECIMAL(10, 2) NOT NULL DEFAULT 0, -- advance amount consumed by this claim
    finance_approved_by_user_id INT NOT NULL,
    settled_at DATETIME NOT NULL DEFAULT GETDATE(),
    status VARCHAR(30) NOT NULL DEFAULT 'Settled',
    CONSTRAINT FK_settlements_claim FOREIGN KEY (claim_id) REFERENCES tbl_expense_claims(claim_id),
    CONSTRAINT FK_settlements_finance_approver FOREIGN KEY (finance_approved_by_user_id) REFERENCES tbl_employees(id),
    CONSTRAINT UQ_settlements_claim UNIQUE (claim_id)
);
GO
