-- ==========================================================
-- 048. Profit Center Name + Self Approval step + Car type.
--
--   1. tbl_organization.profit_center_name - shown with the code in the
--      Book Travel drop-down ("1001 - Metal"). Edited in Org Master
--      (Profit Center Name), or uploaded with a ProfitCenterName /
--      "Profit Center Text" column. One name per profit center.
--      Filled below from the profit center list (profit center list.xlsx);
--      1003, 1031, 4009, 7001 have no name yet ("No employee").
--   2. Workflow step 'Self' (Self Approval): the traveler approves their
--      own request - recorded as Approved automatically. Used in a Special
--      workflow for one Specific user (e.g. Atul Nandkishore Dalmia,
--      100002 - created below when he exists in Employee Master).
--   3. car_type - "Select Car" (Sedan / SUV) on each car of a Car booking
--      (tbl_travel_request_journey) and on each extra car added to a
--      Train / Flight booking (tbl_travel_request_cars).
--
-- Run AFTER 047 and BEFORE deploying the backend that uses it.
-- Safe to re-run.
-- ==========================================================
USE travel_desk_db;
GO

-- 1. Profit Center Name ---------------------------------------------------
IF COL_LENGTH('tbl_organization', 'profit_center_name') IS NULL
    ALTER TABLE tbl_organization ADD profit_center_name NVARCHAR(150) NULL;
GO

UPDATE o SET profit_center_name = n.pc_name
FROM tbl_organization o
JOIN (VALUES
    ('1001', N'Metal'),
    ('1004', N'Nandesari 1'),
    ('1005', N'Nandesari 2'),
    ('1009', N'HO'),
    ('1010', N'Copper trading'),
    ('1014', N'Halol Zinc'),
    ('1015', N'LIB'),
    ('2001', N'TECHNO CHEMICALS'),
    ('3001', N'FUTUREDGE ESTATES LLP'),
    ('4001', N'Kepler Resources Private Limited'),
    ('5001', N'VULCANIS LLP'),
    ('8001', N'SKYWALKER')
) AS n (pc, pc_name) ON LTRIM(RTRIM(o.profit_center)) = n.pc
WHERE o.profit_center_name IS NULL;
GO

-- 2. Self Approval step ---------------------------------------------------
IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_approval_workflow_role')
    ALTER TABLE tbl_approval_workflow DROP CONSTRAINT CK_approval_workflow_role;
GO
ALTER TABLE tbl_approval_workflow ADD CONSTRAINT CK_approval_workflow_role
    CHECK (approver_role IN ('HRAdmin', 'HROptions', 'Manager', 'BusinessHead', 'CMD', 'SpecificUser', 'Self'));
GO

IF EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_approval_log_level')
    ALTER TABLE tbl_approval_log DROP CONSTRAINT CK_approval_log_level;
GO
ALTER TABLE tbl_approval_log ADD CONSTRAINT CK_approval_log_level
    CHECK (approval_level IN ('Manager', 'BusinessHead', 'CMD', 'HRAdmin', 'HROptions', 'Finance', 'TravelHead', 'MainAdmin', 'SpecificUser', 'Self'));
GO

-- Special workflow "Self Approval - Atul Nandkishore Dalmia (<type>)": one
-- rule per request type. His approval steps become Self Approval followed
-- by the Admin / HR steps of that type's normal workflow (saved steps, else
-- the defaults of 043), so Admin / HR still shares options / books.
-- Created once; edit them on Approval Workflow > Special workflows.
DECLARE @atul INT = (SELECT TOP 1 id FROM tbl_employees WHERE LTRIM(RTRIM(employee_code)) = '100002');
IF @atul IS NOT NULL
   AND OBJECT_ID('tbl_approval_workflow_rule', 'U') IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM tbl_approval_workflow_rule WHERE match_type = 'User' AND match_value = CAST(@atul AS NVARCHAR(20)))
BEGIN
    DECLARE @defaults TABLE (request_type VARCHAR(30), step_order INT, approver_role VARCHAR(30));
    INSERT INTO @defaults VALUES
        ('Car', 1, 'HRAdmin'),
        ('Train', 1, 'HROptions'), ('Train', 2, 'HRAdmin'),
        ('Flight-Domestic', 1, 'HROptions'), ('Flight-Domestic', 2, 'HRAdmin'),
        ('Flight-International', 1, 'HROptions'), ('Flight-International', 2, 'HRAdmin'),
        ('Hotel', 1, 'HRAdmin');

    DECLARE @type VARCHAR(30), @ruleId INT;
    DECLARE type_cursor CURSOR LOCAL FAST_FORWARD FOR
        SELECT request_type FROM (VALUES ('Car'), ('Train'), ('Flight-Domestic'), ('Flight-International'), ('Hotel')) AS t (request_type);
    OPEN type_cursor;
    FETCH NEXT FROM type_cursor INTO @type;
    WHILE @@FETCH_STATUS = 0
    BEGIN
        INSERT INTO tbl_approval_workflow_rule (rule_name, match_type, match_value, request_types, is_active)
        VALUES (N'Self Approval - Atul Nandkishore Dalmia (' + @type + N')', 'User', CAST(@atul AS NVARCHAR(20)), @type, 1);
        SET @ruleId = SCOPE_IDENTITY();

        INSERT INTO tbl_approval_workflow_rule_step (rule_id, stage, step_order, approver_role, approver_user_id)
        VALUES (@ruleId, 'Approval', 1, 'Self', NULL);

        IF EXISTS (SELECT 1 FROM tbl_approval_workflow WHERE request_type = @type AND stage = 'Approval')
            INSERT INTO tbl_approval_workflow_rule_step (rule_id, stage, step_order, approver_role, approver_user_id)
            SELECT @ruleId, 'Approval', 1 + ROW_NUMBER() OVER (ORDER BY step_order), approver_role, NULL
            FROM tbl_approval_workflow
            WHERE request_type = @type AND stage = 'Approval' AND approver_role IN ('HROptions', 'HRAdmin');
        ELSE
            INSERT INTO tbl_approval_workflow_rule_step (rule_id, stage, step_order, approver_role, approver_user_id)
            SELECT @ruleId, 'Approval', 1 + step_order, approver_role, NULL
            FROM @defaults WHERE request_type = @type;

        FETCH NEXT FROM type_cursor INTO @type;
    END
    CLOSE type_cursor;
    DEALLOCATE type_cursor;
END
GO

-- 3. Car type -------------------------------------------------------------
IF COL_LENGTH('tbl_travel_request_journey', 'car_type') IS NULL
    ALTER TABLE tbl_travel_request_journey ADD car_type VARCHAR(20) NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_travel_request_journey_car_type')
    ALTER TABLE tbl_travel_request_journey ADD CONSTRAINT CK_travel_request_journey_car_type
        CHECK (car_type IS NULL OR car_type IN ('Sedan', 'SUV'));
GO

IF COL_LENGTH('tbl_travel_request_cars', 'car_type') IS NULL
    ALTER TABLE tbl_travel_request_cars ADD car_type VARCHAR(20) NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = 'CK_travel_request_cars_car_type')
    ALTER TABLE tbl_travel_request_cars ADD CONSTRAINT CK_travel_request_cars_car_type
        CHECK (car_type IS NULL OR car_type IN ('Sedan', 'SUV'));
GO
