-- ==========================================================
-- Adds tbl_employee_saved_documents — supporting documents (Aadhaar /
-- Passport / Other Govt ID) saved once against an employee's profile
-- and auto-attached to future travel request bookings. See
-- schema/23_tbl_employee_saved_documents.sql for the fresh-install
-- version of this same table; this script is for upgrading a database
-- created before that file existed. Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

IF NOT EXISTS (SELECT 1 FROM sys.tables WHERE name = 'tbl_employee_saved_documents')
BEGIN
    CREATE TABLE tbl_employee_saved_documents (
        document_id INT IDENTITY(1,1) PRIMARY KEY,
        user_id INT NOT NULL,
        document_type VARCHAR(30) NOT NULL,
        file_path VARCHAR(255) NOT NULL,
        original_name VARCHAR(255) NULL,
        mime_type VARCHAR(100) NULL,
        file_size_bytes INT NULL,
        uploaded_at DATETIME NOT NULL DEFAULT GETDATE(),
        CONSTRAINT FK_employee_saved_documents_user FOREIGN KEY (user_id) REFERENCES tbl_employees(id),
        CONSTRAINT CK_employee_saved_documents_type CHECK (document_type IN ('Aadhaar', 'Passport', 'OtherGovtId')),
        CONSTRAINT UQ_employee_saved_documents_user_type UNIQUE (user_id, document_type)
    );

    CREATE INDEX IX_employee_saved_documents_user ON tbl_employee_saved_documents (user_id);
END
GO
