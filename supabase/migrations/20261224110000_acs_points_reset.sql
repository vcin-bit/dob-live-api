-- Clears the marks that the old "Run Assessment" button filled in by counting rows,
-- and corrects the wording and numbers of the 78 ACS points.
-- Run once, after the code that needs a proof link for every point is live.
begin;

-- 1. Keep a copy of every old mark
insert into acs_audit_log (company_id, user_id, action_type, target_type, target_id, old_values, notes)
select a.company_id, a.updated_by, 'automatic_mark_cleared', 'indicator', a.indicator_id,
       to_jsonb(a) || jsonb_build_object('indicator_code', i.indicator_code, 'indicator_text', i.indicator_text),
       'Copy of an automatic mark, kept before the reset'
from company_acs_assessment a
join acs_indicators i on i.id = a.indicator_id
where a.evidence_notes like 'Auto-collected%';

-- 2. Clear only the automatic marks, never one that a person has set
delete from company_acs_assessment where evidence_notes like 'Auto-collected%';

-- 3. Keep a copy of the old wording of all 78 points
insert into acs_audit_log (action_type, target_type, target_id, old_values, notes)
select 'point_reworded', 'indicator', id, to_jsonb(i), 'Copy of the old wording, kept before the reset' from acs_indicators i;

-- 4. The points, in our own short words with the workbook's numbers
update acs_indicators i
set criterion_id = v.criterion_id, indicator_code = v.code, indicator_text = v.words, evidence_requirements = null
from (values
  (1, 1, '1.1.1', 'Clear approach to business that is acted on and told to all staff'),
  (2, 1, '1.1.2', 'Key stakeholders know our approach'),
  (3, 1, '1.1.3', 'Business plan, with a review schedule'),
  (4, 1, '1.2.1', 'Critical success factors and measures'),
  (5, 1, '1.2.2', 'Goals, objectives and targets visible at all levels'),
  (6, 1, '1.2.3', 'Procedures to meet working standards and codes of practice'),
  (7, 1, '1.3.1', 'Internal and external communications handled well'),
  (8, 1, '1.4.1', 'Social responsibility and environment policy'),
  (9, 1, '1.4.2', 'Activities that improve the industry''s reputation with police, community and customers'),
  (10, 1, '1.4.3', 'Counter-terrorism awareness'),
  (11, 1, '1.5.1', 'Regular review against success factors'),
  (12, 2, '2.1.1', 'Key service delivery processes known by all'),
  (13, 2, '2.2.1', 'Plan to keep services running'),
  (14, 2, '2.3.1', 'Customers'' requirements are met'),
  (15, 2, '2.3.2', 'Everyone knows how our work affects consumers'),
  (16, 2, '2.3.3', 'Customer contracts are managed'),
  (17, 2, '2.4.1', 'Subcontractors agreed with customers and quality checked'),
  (18, 2, '2.4.2', 'Performance indicators and service level agreements'),
  (19, 2, '2.4.3', 'Incident procedures'),
  (20, 2, '2.4.4', 'Procedures regularly reviewed'),
  (21, 2, '2.4.5', 'Making sure staff attend site'),
  (22, 2, '2.5.1', 'Site improvement plans based on performance'),
  (23, 2, '2.5.2', 'Procedures for making changes'),
  (24, 2, '2.6.1', 'Regular review against service levels'),
  (25, 3, '3.1.1', 'Purchasing procedures'),
  (26, 3, '3.1.2', 'Working with suppliers to improve'),
  (27, 3, '3.2.1', 'Professional advice to customers'),
  (28, 3, '3.2.2', 'Responding to tenders and requests'),
  (29, 3, '3.2.3', 'Process for winning new business'),
  (30, 3, '3.3.1', 'Customer site visits'),
  (31, 3, '3.3.2', 'Complaints procedure'),
  (32, 3, '3.4.1', 'Approach to consumer contact'),
  (33, 3, '3.5.1', 'Review of customer opinions'),
  (34, 4, '4.1.1', 'Funding to achieve the business plan'),
  (35, 4, '4.2.1', 'Payroll clearly and well managed'),
  (36, 4, '4.2.2', 'Sound financial controls'),
  (37, 4, '4.2.3', 'Fit and proper management structure and authority levels'),
  (38, 4, '4.2.4', 'Enough insurance for contracts'),
  (39, 4, '4.3.1', 'Analysis of our market'),
  (40, 4, '4.4.1', 'Regular review of key financial figures'),
  (41, 5, '5.1.1', 'Right version of documents available where needed'),
  (42, 5, '5.1.2', 'Data protection law followed'),
  (43, 5, '5.2.1', 'Lease or ownership papers for premises'),
  (44, 5, '5.2.2', 'Control room fit for purpose'),
  (45, 5, '5.2.3', 'Equipment recorded and maintained'),
  (46, 5, '5.2.4', 'Technology improves service and staff safety'),
  (47, 5, '5.3.1', 'Regular review of resources and data'),
  (48, 6, '6.1.1', 'Recruitment policy'),
  (49, 6, '6.1.2', 'Staff records kept, including vetting and licence checks'),
  (50, 6, '6.1.3', 'Terms and conditions of employment'),
  (51, 6, '6.1.4', 'Disciplinary and grievance procedure'),
  (52, 6, '6.1.5', 'Transfer of undertakings (TUPE) policy'),
  (53, 6, '6.1.6', 'Roles and responsibilities defined'),
  (54, 6, '6.1.7', 'Equality and diversity policy'),
  (55, 6, '6.1.8', 'Process for getting staff opinions'),
  (56, 6, '6.2.1', 'Training policy and procedures'),
  (57, 6, '6.2.2', 'Induction pack and training'),
  (58, 6, '6.2.3', 'All staff trained to the required standard'),
  (59, 6, '6.2.4', 'Site-specific training and induction'),
  (60, 6, '6.2.5', 'Training plans and records for all staff'),
  (61, 6, '6.3.1', 'Holiday entitlement policy'),
  (62, 6, '6.3.2', 'Pensions policy'),
  (63, 6, '6.3.3', 'Health and safety policy and procedures'),
  (64, 6, '6.3.4', 'Welfare and benefits'),
  (65, 6, '6.3.5', 'Staff appraisals'),
  (66, 6, '6.3.6', 'Self learning encouraged'),
  (67, 6, '6.3.7', 'Developing staff, especially future leaders'),
  (68, 6, '6.4.1', 'Working hours law followed'),
  (69, 6, '6.4.2', 'Wage law followed'),
  (70, 6, '6.5.1', 'Review of staff performance indicators'),
  (71, 6, '6.5.2', 'Review of staff opinions'),
  (72, 7, '7.1.1', 'Leaders know the law, working practices and standards'),
  (73, 7, '7.1.2', 'Managers and directors help write and understand procedures'),
  (74, 7, '7.2.1', 'Leaders ask for feedback and have development plans'),
  (75, 7, '7.3.1', 'High values or code of ethics across the company'),
  (76, 7, '7.4.1', 'Leaders join in with improvement'),
  (77, 7, '7.4.2', 'Leaders recognise good work'),
  (78, 7, '7.5.1', 'Leaders review results and drive improvement')
) as v(id, criterion_id, code, words)
where i.id = v.id;

commit;

-- To put the old marks and wording back:
--   insert into company_acs_assessment select r.* from acs_audit_log l,
--     jsonb_populate_record(null::company_acs_assessment, l.old_values) r where l.action_type = 'automatic_mark_cleared';
--   update acs_indicators i set criterion_id = r.criterion_id, indicator_code = r.indicator_code, indicator_text = r.indicator_text,
--     evidence_requirements = r.evidence_requirements from acs_audit_log l, jsonb_populate_record(null::acs_indicators, l.old_values) r
--     where l.action_type = 'point_reworded' and i.id = r.id;
