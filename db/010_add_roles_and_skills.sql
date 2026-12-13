-- Migration 010: Add missing roles (job_titles), skills, and job_title_skills links as DRAFT.
-- Idempotent, single-transaction, with pre-checks, audit logging, and summary counts.
-- Do NOT run automatically; apply manually in Supabase SQL Editor.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

create temp table _bulk_010_summary (
  entity text not null,
  inserted_count integer not null,
  already_existed_count integer not null
) on commit drop;

do $$
declare
  v_admin_id text;
  v_collision text;
  v_bad_area text;
  v_skills_total integer := 0;
  v_skills_inserted integer := 0;
  v_jobs_total integer := 0;
  v_jobs_inserted integer := 0;
  v_links_total integer := 0;
  v_links_inserted integer := 0;
  r record;
begin
  -- 1. Resolve admin user id from profiles
  select id into v_admin_id
  from profiles
  where email = 'tushargirinath26@gmail.com'
  limit 1;

  if v_admin_id is null then
    raise exception 'Profile not found for email tushargirinath26@gmail.com. Aborting.';
  end if;

  -- 2. Stage new skills (all normalized_name values follow normalizeSkillName: trim, collapse spaces, lower)
  create temp table _new_skills (
    id text not null,
    name text not null,
    normalized_name text not null,
    slug text not null,
    group_name text not null,
    description text not null
  ) on commit drop;

  insert into _new_skills (id, name, normalized_name, slug, group_name, description) values
    ('skill-webpack', 'Webpack', 'webpack', 'webpack', 'Frontend', 'Module bundling, loaders, plugins and asset optimization.'),
    ('skill-multimodal-ai', 'Multimodal AI', 'multimodal ai', 'multimodal-ai', 'AI & ML', 'Vision-language models, cross-modal embeddings and multimodal reasoning.'),
    ('skill-fine-tuning', 'Fine-Tuning', 'fine-tuning', 'fine-tuning', 'AI & ML', 'LoRA, QLoRA, supervised fine-tuning and alignment of foundation models.'),
    ('skill-artificial-intelligence', 'Artificial Intelligence', 'artificial intelligence', 'artificial-intelligence', 'AI & ML', 'Core AI concepts, search, reasoning and modern intelligent systems.'),
    ('skill-generative-ai', 'Generative AI', 'generative ai', 'generative-ai', 'AI & ML', 'LLMs, diffusion models, prompting and generative AI applications.'),
    ('skill-agentic-ai', 'Agentic AI', 'agentic ai', 'agentic-ai', 'AI & ML', 'Tool-using AI agents, planning loops, memory and multi-agent orchestration.'),
    ('skill-product-strategy', 'Product Strategy', 'product strategy', 'product-strategy', 'Product', 'Product vision, roadmapping, positioning and market prioritization.'),
    ('skill-product-analytics', 'Product Analytics', 'product analytics', 'product-analytics', 'Product', 'Funnels, retention cohorts, experimentation and product telemetry.'),
    ('skill-computer-networking', 'Computer Networking', 'computer networking', 'computer-networking', 'Networking', 'OSI model, TCP/IP, routing, switching and network protocols.'),
    ('skill-ip-networking', 'IP Networking', 'ip networking', 'ip-networking', 'Networking', 'IPv4/IPv6 addressing, subnetting, CIDR, NAT and DHCP.'),
    ('skill-network-infrastructure', 'Network Infrastructure', 'network infrastructure', 'network-infrastructure', 'Networking', 'Routers, switches, VLANs, load balancers and enterprise topology.'),
    ('skill-network-troubleshooting', 'Network Troubleshooting', 'network troubleshooting', 'network-troubleshooting', 'Networking', 'Packet capture, DNS/routing diagnostics and latency resolution.'),
    ('skill-vanilla-javascript', 'Vanilla JavaScript', 'vanilla javascript', 'vanilla-javascript', 'Frontend', 'Core browser JavaScript without frameworks, events and web APIs.'),
    ('skill-dom-manipulation', 'DOM Manipulation', 'dom manipulation', 'dom-manipulation', 'Frontend', 'DOM traversal, event delegation, mutation observers and rendering.'),
    ('skill-functional-programming', 'Functional Programming', 'functional programming', 'functional-programming', 'Programming', 'Pure functions, immutability, higher-order functions and composition.'),
    ('skill-oracle-database', 'Oracle Database', 'oracle database', 'oracle-database', 'Databases', 'Oracle SQL, PL/SQL, tablespaces and enterprise administration.'),
    ('skill-sql-server', 'SQL Server', 'sql server', 'sql-server', 'Databases', 'Microsoft SQL Server, T-SQL, indexing and administration.'),
    ('skill-database-backup-and-recovery', 'Database Backup & Recovery', 'database backup & recovery', 'database-backup-and-recovery', 'Databases', 'Point-in-time recovery, snapshots, backup strategies and DR drills.'),
    ('skill-database-security', 'Database Security', 'database security', 'database-security', 'Databases', 'RBAC, encryption at rest/transit, auditing and least-privilege access.'),
    ('skill-replication', 'Replication', 'replication', 'replication', 'Databases', 'Primary-replica streaming, logical replication, failover and lag tuning.'),
    ('skill-performance-tuning', 'Performance Tuning', 'performance tuning', 'performance-tuning', 'Databases', 'Query plans, index tuning, connection pooling and bottleneck analysis.'),
    ('skill-embedded-c', 'Embedded C', 'embedded c', 'embedded-c', 'Systems', 'Low-level C programming, registers, memory-mapped I/O and firmware.'),
    ('skill-rtos', 'RTOS', 'rtos', 'rtos', 'Systems', 'Real-time operating systems, task scheduling, interrupts and IPC.'),
    ('skill-android-sdk', 'Android SDK', 'android sdk', 'android-sdk', 'Mobile', 'Android Jetpack, Compose, lifecycles and Play Store delivery.'),
    ('skill-ios-sdk', 'iOS SDK', 'ios sdk', 'ios-sdk', 'Mobile', 'SwiftUI, UIKit, Combine, CoreData and App Store delivery.'),
    ('skill-aspnet-core', 'ASP.NET Core', 'asp.net core', 'aspnet-core', 'Backend', 'Web APIs, middleware, dependency injection and Entity Framework.');

  -- 3. Stage new job titles (CODING only for Python/JS roles; BASIC_SKILLS_MCQ for others)
  create temp table _new_job_titles (
    id text not null,
    area_of_interest_id text not null,
    name text not null,
    slug text not null,
    assessment_flow text not null,
    supports_coding_mode boolean not null,
    description text not null
  ) on commit drop;

  insert into _new_job_titles (id, area_of_interest_id, name, slug, assessment_flow, supports_coding_mode, description) values
    ('job-python-developer', 'area-software-development', 'Python Developer', 'python-developer', 'CODING', true, 'Builds backend services, APIs, automation and data pipelines in Python.'),
    ('job-javascript-developer', 'area-software-development', 'JavaScript Developer', 'javascript-developer', 'CODING', true, 'Builds interactive web applications and services using modern JavaScript.'),
    ('job-react-developer', 'area-software-development', 'React Developer', 'react-developer', 'CODING', true, 'Develops component-driven web interfaces with React and TypeScript.'),
    ('job-java-developer', 'area-software-development', 'Java Developer', 'java-developer', 'BASIC_SKILLS_MCQ', false, 'Designs and maintains enterprise backend applications in Java and Spring Boot.'),
    ('job-android-developer', 'area-software-development', 'Android Developer', 'android-developer', 'BASIC_SKILLS_MCQ', false, 'Builds native Android mobile applications using Kotlin and Android SDK.'),
    ('job-ios-developer', 'area-software-development', 'iOS Developer', 'ios-developer', 'BASIC_SKILLS_MCQ', false, 'Builds native iOS mobile applications using Swift and iOS SDK.'),
    ('job-dotnet-developer', 'area-software-development', '.NET Developer', 'dotnet-developer', 'BASIC_SKILLS_MCQ', false, 'Builds scalable backend services and web apps with C# and .NET.'),
    ('job-embedded-systems-engineer', 'area-software-development', 'Embedded Systems Engineer', 'embedded-systems-engineer', 'BASIC_SKILLS_MCQ', false, 'Develops firmware, device drivers and real-time embedded software.'),
    ('job-network-engineer', 'area-cloud-devops', 'Network Engineer', 'network-engineer', 'BASIC_SKILLS_MCQ', false, 'Designs, secures and troubleshoots enterprise IP networks and infrastructure.'),
    ('job-database-administrator', 'area-cloud-devops', 'Database Administrator', 'database-administrator', 'BASIC_SKILLS_MCQ', false, 'Manages database availability, security, backups, replication and tuning.'),
    ('job-systems-engineer', 'area-cloud-devops', 'Systems Engineer', 'systems-engineer', 'BASIC_SKILLS_MCQ', false, 'Administers Linux/cloud infrastructure, automation and system reliability.'),
    ('job-it-support-engineer', 'area-customer-support', 'IT Support Engineer', 'it-support-engineer', 'BASIC_SKILLS_MCQ', false, 'Resolves hardware, OS, networking and end-user technical incidents.'),
    ('job-cybersecurity-analyst', 'area-cyber-security', 'Cybersecurity Analyst', 'cybersecurity-analyst', 'BASIC_SKILLS_MCQ', false, 'Monitors security alerts, assesses vulnerabilities and responds to incidents.'),
    ('job-qa-engineer-software-tester', 'area-quality-assurance', 'QA Engineer / Software Tester', 'qa-engineer-software-tester', 'BASIC_SKILLS_MCQ', false, 'Plans test cases, executes manual/API tests and ensures release quality.'),
    ('job-automation-test-engineer', 'area-quality-assurance', 'Automation Test Engineer', 'automation-test-engineer', 'CODING', true, 'Builds automated UI, API and regression test suites in CI/CD.'),
    ('job-ai-ml-research-engineer', 'area-ai-machine-learning', 'AI/ML Research Engineer', 'ai-ml-research-engineer', 'CODING', true, 'Researches and fine-tunes deep learning, CV, NLP and multimodal models.'),
    ('job-ai-engineer', 'area-ai-machine-learning', 'AI Engineer', 'ai-engineer', 'CODING', true, 'Builds production Generative AI, RAG and agentic AI applications.'),
    ('job-mis-executive', 'area-data-analytics', 'MIS Executive', 'mis-executive', 'BASIC_SKILLS_MCQ', false, 'Prepares management reports, dashboards and automated Excel/SQL pipelines.'),
    ('job-statistical-analyst', 'area-data-analytics', 'Statistical Analyst', 'statistical-analyst', 'BASIC_SKILLS_MCQ', false, 'Applies statistical modeling, hypothesis testing and data analysis.'),
    ('job-product-manager', 'area-business-analysis', 'Product Manager', 'product-manager', 'BASIC_SKILLS_MCQ', false, 'Defines product strategy, roadmaps, analytics and agile execution.');

  -- 4. Pre-checks: fail cleanly on any area mismatch or id/slug/compact-key collision
  select string_agg(distinct nj.name || ' (' || nj.area_of_interest_id || ')', ', ')
  into v_bad_area
  from _new_job_titles nj
  left join areas_of_interest a on a.id = nj.area_of_interest_id
  where a.id is null or a.assessment_classification <> 'ROLE_BASED';

  if v_bad_area is not null then
    raise exception 'Target area missing or not ROLE_BASED for: %', v_bad_area;
  end if;

  select string_agg(ns.id || '/' || ns.slug || ' -> existing ' || s.id || ' (' || s.name || ')', '; ')
  into v_collision
  from _new_skills ns
  join skills s
    on (s.id = ns.id or s.slug = ns.slug or regexp_replace(lower(s.name), '[^a-z0-9+#]', '', 'g') = regexp_replace(lower(ns.name), '[^a-z0-9+#]', '', 'g'))
   and s.normalized_name <> ns.normalized_name;

  if v_collision is not null then
    raise exception 'Skill id/slug/compact-key collision with different existing skill(s): %', v_collision;
  end if;

  select string_agg(nj.id || '/' || nj.slug || ' -> existing ' || jt.id || ' (' || jt.name || ' in ' || jt.area_of_interest_id || ')', '; ')
  into v_collision
  from _new_job_titles nj
  join job_titles jt
    on (jt.id = nj.id or jt.slug = nj.slug)
   and (lower(trim(jt.name)) <> lower(trim(nj.name)) or jt.area_of_interest_id <> nj.area_of_interest_id);

  if v_collision is not null then
    raise exception 'Job title id/slug collision with different existing role(s): %', v_collision;
  end if;

  -- 5. Insert new skills as DRAFT + audit log
  select count(*) into v_skills_total from _new_skills;

  for r in
    insert into skills (
      id, name, normalized_name, slug, group_name, description,
      active, publish_status, published_at, published_by,
      created_by, updated_by, updated_at
    )
    select
      ns.id, ns.name, ns.normalized_name, ns.slug, ns.group_name, ns.description,
      true, 'DRAFT', null, null,
      v_admin_id, v_admin_id, now()
    from _new_skills ns
    where not exists (
      select 1 from skills s
      where s.id = ns.id or s.normalized_name = ns.normalized_name or s.slug = ns.slug
    )
    returning id, name
  loop
    v_skills_inserted := v_skills_inserted + 1;
    insert into admin_audit_log (id, admin_user_id, action, entity_type, entity_id, before, after)
    values (
      'aud-' || substring(md5('010-skill-' || r.id || '-' || clock_timestamp()::text), 1, 16),
      v_admin_id,
      'CREATE',
      'SKILL',
      r.id,
      null,
      jsonb_build_object('name', r.name, 'status', 'DRAFT', 'source', 'bulk-sql')
    );
  end loop;

  -- 6. Insert new job titles as DRAFT + audit log
  select count(*) into v_jobs_total from _new_job_titles;

  for r in
    insert into job_titles (
      id, area_of_interest_id, name, slug, assessment_flow, description,
      supports_coding_mode, active, publish_status, published_at, published_by,
      created_by, updated_by, updated_at
    )
    select
      nj.id, nj.area_of_interest_id, nj.name, nj.slug, nj.assessment_flow, nj.description,
      nj.supports_coding_mode, true, 'DRAFT', null, null,
      v_admin_id, v_admin_id, now()
    from _new_job_titles nj
    where not exists (
      select 1 from job_titles jt
      where jt.id = nj.id
         or jt.slug = nj.slug
         or (jt.area_of_interest_id = nj.area_of_interest_id and lower(trim(jt.name)) = lower(trim(nj.name)))
    )
    returning id, name
  loop
    v_jobs_inserted := v_jobs_inserted + 1;
    insert into admin_audit_log (id, admin_user_id, action, entity_type, entity_id, before, after)
    values (
      'aud-' || substring(md5('010-job-' || r.id || '-' || clock_timestamp()::text), 1, 16),
      v_admin_id,
      'CREATE',
      'JOB_TITLE',
      r.id,
      null,
      jsonb_build_object('name', r.name, 'status', 'DRAFT', 'source', 'bulk-sql')
    );
  end loop;

  -- 7. Link skills to existing (12) and new (20) roles (idempotent)
  create temp table _desired_links (
    job_slug text not null,
    skill_norm text not null,
    weight numeric(4,2) not null,
    is_core boolean not null
  ) on commit drop;

  insert into _desired_links (job_slug, skill_norm, weight, is_core) values
    -- Software Engineer (existing)
    ('software-engineer', 'python', 1.20, true),
    ('software-engineer', 'sql', 1.10, true),
    ('software-engineer', 'data structures', 1.20, true),
    ('software-engineer', 'algorithms', 1.10, false),
    ('software-engineer', 'rest apis', 1.10, true),
    ('software-engineer', 'git', 1.00, false),
    ('software-engineer', 'aws', 1.00, false),

    -- DevOps Engineer (existing)
    ('devops-engineer', 'jenkins', 1.10, true),
    ('devops-engineer', 'ci/cd', 1.20, true),
    ('devops-engineer', 'terraform', 1.20, true),
    ('devops-engineer', 'docker', 1.20, true),
    ('devops-engineer', 'kubernetes', 1.20, true),

    -- AI/ML Research Engineer (new)
    ('ai-ml-research-engineer', 'deep learning', 1.30, true),
    ('ai-ml-research-engineer', 'computer vision', 1.10, true),
    ('ai-ml-research-engineer', 'natural language processing', 1.10, true),
    ('ai-ml-research-engineer', 'python', 1.20, true),
    ('ai-ml-research-engineer', 'multimodal ai', 1.00, false),
    ('ai-ml-research-engineer', 'fine-tuning', 1.00, false),

    -- Frontend Developer (existing)
    ('frontend-developer', 'html5', 1.10, true),
    ('frontend-developer', 'css3', 1.10, true),
    ('frontend-developer', 'angular', 1.00, false),
    ('frontend-developer', 'ui design', 1.00, false),
    ('frontend-developer', 'ux design', 1.00, false),
    ('frontend-developer', 'webpack', 1.00, false),

    -- Python Developer (new)
    ('python-developer', 'python', 1.40, true),
    ('python-developer', 'django', 1.10, true),
    ('python-developer', 'fastapi', 1.20, true),
    ('python-developer', 'sql', 1.00, false),
    ('python-developer', 'numpy', 1.00, false),
    ('python-developer', 'pandas', 1.00, false),

    -- Backend Developer (existing)
    ('backend-developer', 'go', 1.10, false),
    ('backend-developer', 'postgresql', 1.20, true),
    ('backend-developer', 'system design', 1.30, true),
    ('backend-developer', 'redis', 1.10, false),
    ('backend-developer', 'kubernetes', 1.00, false),

    -- Product Manager (new)
    ('product-manager', 'product strategy', 1.30, true),
    ('product-manager', 'product analytics', 1.20, true),
    ('product-manager', 'a/b testing', 1.10, true),
    ('product-manager', 'agile', 1.10, true),
    ('product-manager', 'jira', 1.00, false),
    ('product-manager', 'scrum', 1.00, false),

    -- Full Stack Developer (existing)
    ('full-stack-developer', 'react', 1.20, true),
    ('full-stack-developer', 'node.js', 1.20, true),
    ('full-stack-developer', 'typescript', 1.20, true),
    ('full-stack-developer', 'express.js', 1.00, false),
    ('full-stack-developer', 'mongodb', 1.00, false),

    -- Network Engineer (new)
    ('network-engineer', 'computer networking', 1.30, true),
    ('network-engineer', 'ip networking', 1.20, true),
    ('network-engineer', 'network infrastructure', 1.20, true),
    ('network-engineer', 'network security', 1.10, true),
    ('network-engineer', 'network troubleshooting', 1.20, true),

    -- Data Analyst (existing)
    ('data-analyst', 'power bi', 1.20, true),
    ('data-analyst', 'data visualization', 1.20, true),
    ('data-analyst', 'sql', 1.30, true),
    ('data-analyst', 'excel', 1.00, false),

    -- AI Engineer (new)
    ('ai-engineer', 'artificial intelligence', 1.20, true),
    ('ai-engineer', 'machine learning', 1.20, true),
    ('ai-engineer', 'generative ai', 1.30, true),
    ('ai-engineer', 'agentic ai', 1.20, true),
    ('ai-engineer', 'rag', 1.30, true),
    ('ai-engineer', 'python', 1.00, false),

    -- JavaScript Developer (new)
    ('javascript-developer', 'javascript', 1.40, true),
    ('javascript-developer', 'vanilla javascript', 1.20, true),
    ('javascript-developer', 'typescript', 1.20, true),
    ('javascript-developer', 'dom manipulation', 1.10, true),
    ('javascript-developer', 'functional programming', 1.00, false),

    -- Database Administrator (new)
    ('database-administrator', 'mysql', 1.20, true),
    ('database-administrator', 'postgresql', 1.20, true),
    ('database-administrator', 'database backup & recovery', 1.30, true),
    ('database-administrator', 'database security', 1.20, true),
    ('database-administrator', 'performance tuning', 1.20, true),
    ('database-administrator', 'oracle database', 1.00, false),
    ('database-administrator', 'sql server', 1.00, false),
    ('database-administrator', 'replication', 1.00, false),

    -- React Developer (new)
    ('react-developer', 'react', 1.40, true),
    ('react-developer', 'typescript', 1.20, true),
    ('react-developer', 'javascript', 1.20, true),
    ('react-developer', 'html5', 1.00, false),
    ('react-developer', 'css3', 1.00, false),

    -- Java Developer (new)
    ('java-developer', 'java', 1.40, true),
    ('java-developer', 'spring boot', 1.30, true),
    ('java-developer', 'sql', 1.10, true),
    ('java-developer', 'rest apis', 1.00, false),
    ('java-developer', 'docker', 1.00, false),

    -- Android Developer (new)
    ('android-developer', 'kotlin', 1.40, true),
    ('android-developer', 'android sdk', 1.30, true),
    ('android-developer', 'java', 1.10, true),
    ('android-developer', 'rest apis', 1.00, false),
    ('android-developer', 'git', 1.00, false),

    -- iOS Developer (new)
    ('ios-developer', 'swift', 1.40, true),
    ('ios-developer', 'ios sdk', 1.30, true),
    ('ios-developer', 'rest apis', 1.10, true),
    ('ios-developer', 'git', 1.00, false),

    -- .NET Developer (new)
    ('dotnet-developer', 'c#', 1.40, true),
    ('dotnet-developer', '.net', 1.30, true),
    ('dotnet-developer', 'asp.net core', 1.20, true),
    ('dotnet-developer', 'sql server', 1.00, false),
    ('dotnet-developer', 'rest apis', 1.00, false),

    -- Cybersecurity Analyst (new)
    ('cybersecurity-analyst', 'siem', 1.30, true),
    ('cybersecurity-analyst', 'vulnerability assessment', 1.20, true),
    ('cybersecurity-analyst', 'incident response', 1.20, true),
    ('cybersecurity-analyst', 'network security', 1.20, true),

    -- QA Engineer / Software Tester (new)
    ('qa-engineer-software-tester', 'manual testing', 1.30, true),
    ('qa-engineer-software-tester', 'test case design', 1.30, true),
    ('qa-engineer-software-tester', 'api testing', 1.10, true),
    ('qa-engineer-software-tester', 'regression testing', 1.00, false),

    -- Automation Test Engineer (new)
    ('automation-test-engineer', 'test automation', 1.40, true),
    ('automation-test-engineer', 'selenium', 1.20, true),
    ('automation-test-engineer', 'playwright', 1.20, true),
    ('automation-test-engineer', 'api testing', 1.00, false),
    ('automation-test-engineer', 'ci/cd', 1.00, false),

    -- Embedded Systems Engineer (new)
    ('embedded-systems-engineer', 'embedded c', 1.40, true),
    ('embedded-systems-engineer', 'rtos', 1.30, true),
    ('embedded-systems-engineer', 'linux administration', 1.10, true),
    ('embedded-systems-engineer', 'git', 1.00, false),

    -- Systems Engineer (new)
    ('systems-engineer', 'linux administration', 1.30, true),
    ('systems-engineer', 'computer networking', 1.20, true),
    ('systems-engineer', 'network troubleshooting', 1.10, true),
    ('systems-engineer', 'docker', 1.00, false),
    ('systems-engineer', 'aws', 1.00, false),

    -- IT Support Engineer (new)
    ('it-support-engineer', 'troubleshooting', 1.40, true),
    ('it-support-engineer', 'network troubleshooting', 1.20, true),
    ('it-support-engineer', 'computer networking', 1.10, true),
    ('it-support-engineer', 'customer support', 1.00, false),

    -- MIS Executive (new)
    ('mis-executive', 'advanced excel', 1.40, true),
    ('mis-executive', 'excel', 1.20, true),
    ('mis-executive', 'sql', 1.20, true),
    ('mis-executive', 'power bi', 1.00, false),
    ('mis-executive', 'data visualization', 1.00, false),

    -- Statistical Analyst (new)
    ('statistical-analyst', 'statistics', 1.40, true),
    ('statistical-analyst', 'python', 1.20, true),
    ('statistical-analyst', 'sql', 1.10, true),
    ('statistical-analyst', 'a/b testing', 1.00, false),
    ('statistical-analyst', 'data visualization', 1.00, false);

  select count(*) into v_links_total from _desired_links;

  with inserted_links as (
    insert into job_title_skills (id, job_title_id, skill_id, weight, is_core)
    select
      'jts010-' || substring(md5(jt.id || ':' || s.id), 1, 12),
      jt.id,
      s.id,
      dl.weight,
      dl.is_core
    from _desired_links dl
    join job_titles jt on jt.slug = dl.job_slug
    join skills s on s.normalized_name = dl.skill_norm
    on conflict (job_title_id, skill_id) do nothing
    returning id
  )
  select count(*) into v_links_inserted from inserted_links;

  -- 8. One summary audit entry
  insert into admin_audit_log (id, admin_user_id, action, entity_type, entity_id, before, after)
  values (
    'aud-' || substring(md5('010-summary-' || clock_timestamp()::text), 1, 16),
    v_admin_id,
    'CREATE',
    'BULK_SQL',
    '010_add_roles_and_skills',
    null,
    jsonb_build_object(
      'source', 'bulk-sql',
      'job_titles_inserted', v_jobs_inserted,
      'skills_inserted', v_skills_inserted,
      'links_inserted', v_links_inserted
    )
  );

  -- 9. Populate summary result table
  insert into _bulk_010_summary (entity, inserted_count, already_existed_count) values
    ('job_titles', v_jobs_inserted, v_jobs_total - v_jobs_inserted),
    ('skills', v_skills_inserted, v_skills_total - v_skills_inserted),
    ('job_title_skills', v_links_inserted, v_links_total - v_links_inserted);
end $$;

select entity, inserted_count, already_existed_count
from _bulk_010_summary;

commit;
