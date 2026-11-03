-- ==========================================
-- 25. TRAVEL REQUEST MEMBERS (GROUP BOOKING) TABLE
-- ==========================================
-- One row per companion travelling with the requester on a
-- booking_for = 'Group' request. The requester themself is NOT stored
-- here (they are always tbl_travel_requests.requester_code) — this
-- table only holds the extra people, max 10 per request (enforced in
-- backend/controllers/requestController.js: validateGroupMembers).
--
-- member_type = 'Employee' -> employee_id / employee_code point at
--                            tbl_employees; name is a snapshot.
-- member_type = 'Visitor'  -> no employee link; name + mobile only.
--
-- Per-traveler booking data (collected for EVERY traveler on the
-- group's "Traveler Details" table, Step 2):
--   Train                 -> age_years, booking_name_aadhaar (mandatory)
--   Flight (Dom / Intl)   -> frequent_flyer_number (optional)
--   Flight-International  -> passport_number (mandatory)
-- ==========================================
USE travel_desk_db;
GO

CREATE TABLE tbl_travel_request_members (
    member_id INT IDENTITY(1,1) PRIMARY KEY,
    request_id INT NOT NULL,
    member_number INT NOT NULL,
    member_type VARCHAR(20) NOT NULL,
    employee_id INT NULL,
    employee_code VARCHAR(50) NULL,
    member_name NVARCHAR(150) NOT NULL,
    mobile_number VARCHAR(10) NULL,
    age_years INT NULL,
    booking_name_aadhaar NVARCHAR(150) NULL,
    frequent_flyer_number VARCHAR(100) NULL,
    passport_number VARCHAR(50) NULL,
    remarks NVARCHAR(500) NULL,
    created_at DATETIME NOT NULL DEFAULT GETDATE(),
    CONSTRAINT FK_members_request FOREIGN KEY (request_id) REFERENCES tbl_travel_requests(request_id) ON DELETE CASCADE,
    CONSTRAINT FK_members_employee FOREIGN KEY (employee_id) REFERENCES tbl_employees(id),
    CONSTRAINT CK_members_type CHECK (member_type IN ('Employee', 'Visitor')),
    CONSTRAINT UQ_members_request_number UNIQUE (request_id, member_number)
);
GO

CREATE INDEX IX_members_request ON tbl_travel_request_members (request_id, member_number);
GO
CREATE INDEX IX_members_employee ON tbl_travel_request_members (employee_id);
GO
