const { createServerClient } = require('@supabase/ssr');
const { createClient } = require('@supabase/supabase-js');
const dotenv = require('dotenv');
const http = require('http');
const { PrismaClient } = require('@prisma/client');

dotenv.config({ path: '.env.local', override: true });

const prisma = new PrismaClient();

async function getAuthCookies() {
  const anonClient = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );

  const { data, error } = await anonClient.auth.signInWithPassword({
    email: 'perf75112@gmail.com',
    password: 'Password123!'
  });

  if (error || !data?.session) {
    throw new Error('Failed to sign in: ' + error?.message);
  }

  const cookieJar = [];
  const ssrClient = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookies: {
        getAll() { return cookieJar; },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(c => cookieJar.push(c));
        }
      }
    }
  );

  await ssrClient.auth.setSession({
    access_token: data.session.access_token,
    refresh_token: data.session.refresh_token
  });

  const cookieHeader = cookieJar.map(c => `${c.name}=${encodeURIComponent(c.value)}`).join('; ');
  return { cookieHeader, userId: data.user.id };
}

function requestRoute(path, cookieHeader) {
  return new Promise((resolve) => {
    const start = performance.now();
    const req = http.get(
      {
        hostname: 'localhost',
        port: 3000,
        path,
        headers: {
          Cookie: cookieHeader,
          Accept: 'text/html,application/json,*/*'
        }
      },
      (res) => {
        let body = '';
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => {
          const duration = Math.round(performance.now() - start);
          resolve({ path, status: res.statusCode, durationMs: duration, sizeBytes: body.length });
        });
      }
    );
    req.on('error', (err) => {
      resolve({ path, error: err.message, durationMs: Math.round(performance.now() - start) });
    });
  });
}

async function main() {
  const { cookieHeader, userId } = await getAuthCookies();
  console.log('Obtained auth session for perf user:', userId);

  // Find or create assessment for testing subroutes
  let asmt = await prisma.assessment.findFirst({
    where: { userId },
    orderBy: { createdAt: 'desc' }
  });

  if (!asmt) {
    asmt = await prisma.assessment.create({
      data: {
        id: 'asmt_perf_bench_' + Date.now().toString(36),
        userId,
        flow: 'BASIC_MCQ',
        mode: 'MCQ',
        status: 'CONFIGURING',
        categoryId: 'cat-technology',
        areaOfInterestId: 'area-cloud-devops',
        jobTitleId: 'job-cloud-engineer',
        difficulty: 'MEDIUM',
        requestedCount: 5
      }
    });
  }

  console.log('Using assessment ID:', asmt.id, 'status:', asmt.status);

  // Warmup 1 call
  await requestRoute('/assessments', cookieHeader);

  // Measure routes
  const routesToTest = [
    { label: '/assessments', path: '/assessments' },
    { label: '/assessments/new', path: '/assessments/new' },
    { label: 'Catalog categories', path: '/api/catalog/categories' },
    { label: 'Area -> Job titles step', path: '/api/catalog/areas/area-cloud-devops' },
    { label: '/assessments/[id]/jd', path: `/assessments/${asmt.id}/jd` },
    { label: '/assessments/[id]/preview', path: `/assessments/${asmt.id}/preview` },
    { label: '/assessments/[id]/take', path: `/assessments/${asmt.id}/take` },
  ];

  console.log('\n--- MEASURING PRODUCTION PERFORMANCE (BEFORE FIXES) ---');
  const results = [];
  for (const r of routesToTest) {
    // Run 3 iterations and take median
    const runs = [];
    for (let i = 0; i < 3; i++) {
      const res = await requestRoute(r.path, cookieHeader);
      runs.push(res.durationMs);
    }
    runs.sort((a, b) => a - b);
    const median = runs[1];
    results.push({
      label: r.label,
      path: r.path,
      medianMs: median,
      samples: runs
    });
    console.log(`${r.label.padEnd(28)} : ${median} ms (samples: ${runs.join(', ')})`);
  }

  console.log('\nJSON Output:');
  console.log(JSON.stringify(results, null, 2));
}

main().finally(() => prisma.$disconnect());
