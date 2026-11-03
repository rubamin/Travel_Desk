-- ==========================================
-- 03. VENDOR MASTER DATA TABLE
-- ==========================================
USE travel_desk_db;
GO

CREATE TABLE tbl_vendors (
    id INT IDENTITY(1,1) PRIMARY KEY,
    vendor_code VARCHAR(50) UNIQUE NOT NULL,
    vendor_name VARCHAR(150) NOT NULL,
    -- Multi-select capable: stored as a comma-separated list drawn from
    -- Flight, Train, Hotel, Car (validated in the application layer —
    -- see backend/utils/vendorTypes.js). e.g. "Flight,Hotel"
    vendor_type VARCHAR(100) NOT NULL,
    contact_person VARCHAR(100),
    email_id VARCHAR(150) NOT NULL,
    mobile_number VARCHAR(10) NOT NULL,
    is_active BIT NOT NULL DEFAULT 1,
    active_start_date DATE,
    active_end_date DATE
);
GO
