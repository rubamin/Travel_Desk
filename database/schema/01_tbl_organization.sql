-- ==========================================
-- 01. ORGANIZATION MASTER TABLE
-- ==========================================
USE travel_desk_db;
GO

CREATE TABLE tbl_organization (
    id INT IDENTITY(1,1) PRIMARY KEY,
    company_code VARCHAR(50) NOT NULL,
    company_name VARCHAR(150) NOT NULL,
    profit_center VARCHAR(100) NOT NULL,
    plant_location VARCHAR(100) NOT NULL,
    department VARCHAR(100) NOT NULL,
    business_unit VARCHAR(100) NOT NULL
);
GO
