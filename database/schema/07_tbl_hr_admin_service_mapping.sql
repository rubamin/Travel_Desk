-- ==========================================
-- 07. HR ADMIN SERVICE MAPPING TABLE
-- ==========================================
-- Supports MULTIPLE HR Admins, each responsible for a specific
-- ServiceType + ProfitCenter/Location combination. This is what lets a
-- single TravelRequest have its Car portion routed to one HR Admin and
-- its Hotel portion routed to a different HR Admin simultaneously — see
-- backend/utils/hrRouting.js -> resolveHRAdminsForRequest().
-- ==========================================
USE travel_desk_db;
GO

CREATE TABLE tbl_hr_admin_service_mapping (
    mapping_id INT IDENTITY(1,1) PRIMARY KEY,
    user_id INT NOT NULL, -- FK -> tbl_employees(id), the HR Admin
    service_type VARCHAR(30) NOT NULL, -- Car, Train, Flight-Domestic, Flight-International, Hotel
    -- ProfitCenter or a plant/location code. 'ALL' is a supported
    -- wildcard value meaning "this HR Admin handles this ServiceType
    -- everywhere unless a more specific mapping exists".
    profit_center_or_location VARCHAR(100) NOT NULL,
    is_active BIT NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT GETDATE(),
    CONSTRAINT FK_hr_mapping_user FOREIGN KEY (user_id) REFERENCES tbl_employees(id),
    CONSTRAINT CK_hr_mapping_service_type CHECK (
        service_type IN ('Car', 'Train', 'Flight-Domestic', 'Flight-International', 'Hotel')
    )
);
GO

-- Only one ACTIVE mapping may exist per (ServiceType, Location) so
-- resolveHRAdminsForRequest never has to guess between two HR Admins
-- both claiming the exact same slice of work.
CREATE UNIQUE INDEX UX_hr_mapping_service_location_active
ON tbl_hr_admin_service_mapping (service_type, profit_center_or_location)
WHERE is_active = 1;
GO
