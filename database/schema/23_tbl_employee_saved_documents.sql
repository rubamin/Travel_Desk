-- ==========================================
-- 23. EMPLOYEE SAVED DOCUMENTS TABLE
-- ==========================================
-- Backs "My Profile" > Saved Travel Preferences: lets an employee
-- upload supporting documents once (Aadhaar Card, Passport, or an
-- "Other Govt ID") and have them auto-fill/auto-attach on every future
-- travel request booking, instead of re-uploading the same file each
-- time (see frontend/src/pages/MyProfile.jsx and BookTravel.jsx's
-- Aadhaar Card step).
--
-- One row per document type per employee — uploading a new file for a
-- type the employee already has replaces the old row (see
-- backend/controllers/employeeProfileController.js: uploadSavedDocument).
-- ==========================================
USE travel_desk_db;
GO

CREATE TABLE tbl_employee_saved_documents (
    document_id INT IDENTITY(1,1) PRIMARY KEY,
    user_id INT NOT NULL,
    document_type VARCHAR(30) NOT NULL, -- Aadhaar, Passport, OtherGovtId
    file_path VARCHAR(255) NOT NULL,
    original_name VARCHAR(255) NULL,
    mime_type VARCHAR(100) NULL,
    file_size_bytes INT NULL,
    uploaded_at DATETIME NOT NULL DEFAULT GETDATE(),
    CONSTRAINT FK_employee_saved_documents_user FOREIGN KEY (user_id) REFERENCES tbl_employees(id),
    CONSTRAINT CK_employee_saved_documents_type CHECK (document_type IN ('Aadhaar', 'Passport', 'OtherGovtId')),
    CONSTRAINT UQ_employee_saved_documents_user_type UNIQUE (user_id, document_type)
);
GO

CREATE INDEX IX_employee_saved_documents_user ON tbl_employee_saved_documents (user_id);
GO
