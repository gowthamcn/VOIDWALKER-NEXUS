const ARCH_VERB_RE =
  /\b(create|design|plan|prepare|generate|draft|outline|architect|document|define|specify|structure|analyse|analyze|update|revise|refine|refresh|sync|modify|rework|improve|expand)\b/i;

const ARCH_NOUN_RE =
  /\b(architecture|architectural|system\s+design|technical\s+design|project\s+structure|folder\s+structure|blueprint|requirements|tech\s*stack|specification|spec|document(?:ation)?|diagram|er\s+diagram|data\s+flow|module\s+design|readme)\b/i;

const ARCH_UPDATE_RE =
  /\b(update|revise|refresh|sync|modify|rework|latest\s+requirements|existing\s+architecture|amend|evolve)\b/i;

const CODE_BUILD_RE =
  /\b(build|develop|implement|code|program|write\s+(?:the\s+|a\s+|an\s+)?(?:code|app|application|game|module|script|backend|frontend|api|test|tests)|create\s+(?:the\s+|a\s+|an\s+)?(?:index\.html|app\.js|styles\.css|code|app|application|game|module|script|component|endpoint|portal|system|website|site|dashboard)|generate\s+(?:the\s+|a\s+|an\s+)?(?:code|app|application|game|html|js|python|module|script)|index\.html|playable|deploy|drop|wipe|truncate)\b/i;

const CODE_EDIT_RE =
  /\b(change|add|modify|update|enable|support|switch|convert|refactor|extend|integrate|include|improve|enhance|polish|clean\s*up|style|restyle|redesign|upgrade|customize|tweak|adjust|make\s+(?:it|the)|filter|search|theme|dark\s*mode|light\s*mode|dark\s*theme|light\s*theme|background|color|colors|colorful|attractive|vibrant|gradient|sidebar|collapsible|collapse|navbar|nav|header|footer|card|cards|button|buttons|badge|badges|modal|table|form|chart|charts|graph|font|fonts|spacing|layout|responsive|mobile|profile|sort|sorting|report|schema|column|field|department|csv|export|difficulty|timer|pagination|dashboard|authentication|login|remove)\b/i;

const FIX_INTENT_RE =
  /\b(fix|repair|resolve|debug|bug|broken|error|errors|failing|failure|crash|crashing|issue|patch|not\s+working)\b/i;

const EXPLAIN_INTENT_RE =
  /^\s*(?:please\s+|can\s+you\s+)?(explain|describe|summarize|summarise|walk\s+me\s+through|walkthrough|what\s+does|how\s+does|why\s+does|show\s+me\s+how)\b/i;

const RUN_PREVIEW_RE =
  /\b(run\s+(?:the\s+|this\s+)?(?:app|application|project|server|preview)|start\s+(?:the\s+|live\s+)?(?:app|application|preview|server)|launch\s+(?:the\s+|live\s+)?(?:app|application|preview)|open\s+(?:the\s+)?live\s+preview|restart\s+(?:the\s+)?(?:app|application|preview|server)|serve\s+(?:the\s+)?(?:app|application))\b/i;

const TEST_ONLY_RE =
  /\b(run\s+(?:the\s+|all\s+)?tests?|test\s+(?:the\s+|this\s+)?(?:app|application|project)|verify\s+(?:the\s+|this\s+)?(?:app|application|project|build)|check\s+for\s+errors|run\s+verification)\b/i;

const CONFIGURE_RE =
  /^\s*(?:please\s+)?(configure|setup|set\s+up|set\s+(?:env|port|model|timeout|provider))\b/i;

const DELETE_SCOPED_RE =
  /\b(delete|remove)\s+(?:the\s+)?([a-z0-9_.\-/\s]{2,40})/i;

const APPROVAL_RISK_RE =
  /\b(deploy|production|drop\s+(?:table|database|prod|production|audit)|wipe|truncate|destroy\s+(?:all|database)|external_api|release\s+to|secret|credential|api[_\s-]*key|password\s+reset\s+all)\b/i;

const AUDIT_ONLY_RE =
  /\b(audit|review|security\s+check|inspect|verify\s+existing)\b/i;

const GENERIC_PROJECT_NAMES = new Set([
  '',
  'untitled',
  'untitled project',
  'new project',
  'my project',
  'project',
  'test',
  'test project',
  'sample',
  'demo',
  'app',
]);

function inferDomainKeywordsPresent(text) {
  return /\b(tic[\s-]*tac[\s-]*toe|tictactoe|attendance|faculty|student|classroom|task|kanban|todo|inventory|crm|erp|ecommerce|shop|store|blog|chat|forum|booking|hospital|clinic|library|payroll|billing|invoice|analytics|dashboard|portfolio|calculator|quiz|weather|notes|calendar|auth|portal|api|database|sql|react|python|fastapi|express|node|html|css|javascript|mobile|game|cli|bot|workflow|saas|expense|budget|asset|ticket|helpdesk|fitness|recipe|event)\b/i.test(
    text
  );
}

function inferTargetFeatureAndFiles(lower, existingFiles = [], primaryIntent = 'CREATE') {
  const files = Array.isArray(existingFiles) ? existingFiles : [];
  const pickFiles = (pred) => files.filter(pred);
  const styleFiles = pickFiles((f) => /(?:^|\/)styles?\.css$/i.test(f));
  const htmlFiles = pickFiles((f) => /(?:^|\/)index\.html$/i.test(f));
  const jsFiles = pickFiles((f) => /(?:^|\/)app\.js$/i.test(f) || (/\.(?:js|mjs|ts)$/i.test(f) && !f.startsWith('tests/')));
  const backendFiles = pickFiles((f) => /(?:^|\/)(?:server|db|app)\.(?:mjs|js|py)$/i.test(f));

  if (primaryIntent === 'RUN') {
    return {
      targetFeature: 'live_preview_runtime',
      relevantFiles: htmlFiles.length ? [...htmlFiles, ...backendFiles] : files.slice(0, 6),
      expectedChanges: ['Synchronize workspace to disk', 'Start or restart isolated Live Preview runtime'],
      requiredTools: ['workspace_file_read', 'live_preview_runtime'],
    };
  }
  if (primaryIntent === 'TEST') {
    return {
      targetFeature: 'verification_suite',
      relevantFiles: files.filter((f) => !f.startsWith('docs/')).slice(0, 8),
      expectedChanges: ['Run syntax validation, HTML asset checks, and unit tests', 'Run Debugger diagnostic sweep'],
      requiredTools: ['workspace_file_read', 'verification_suite_runner', 'diagnostic_health_sweep'],
    };
  }
  if (primaryIntent === 'EXPLAIN') {
    return {
      targetFeature: 'project_explanation',
      relevantFiles: files.slice(0, 10),
      expectedChanges: ['Inspect workspace files and summarize architecture and behavior without modifying files'],
      requiredTools: ['workspace_file_read', 'rag_vector_search'],
    };
  }
  if (primaryIntent === 'FIX') {
    return {
      targetFeature: 'bug_fix_repair',
      relevantFiles: files.filter((f) => !f.startsWith('docs/')).slice(0, 10),
      expectedChanges: ['Locate failing file or broken syntax/route', 'Apply targeted repair and re-run verification'],
      requiredTools: ['workspace_file_read', 'verification_suite_runner', 'root_cause_patcher', 'workspace_file_write'],
    };
  }

  let targetFeature = 'general_feature';
  const expectedChanges = [];
  const relevant = new Set([...styleFiles, ...htmlFiles, ...jsFiles]);

  if (/\b(light\s*theme|light\s*mode|dashboard\s+background|card|cards|dark\s*theme|dark\s*mode)\b/i.test(lower)) {
    targetFeature = /\bcard/i.test(lower) ? 'light_theme_cards' : 'theme_switch';
    expectedChanges.push('Update CSS theme tokens and dashboard/card visual hierarchy');
  }
  if (/\b(colorful|attractive|vibrant|gradient|polish|pretty|beautiful|modernize|modern\s+ui)\b/i.test(lower)) {
    targetFeature = targetFeature === 'general_feature' ? 'ui_styling' : `${targetFeature}+ui_styling`;
    expectedChanges.push('Enhance color palette, gradients, card contrast, and interactive hover styling');
  }
  if (/\b(search|filter)\b/i.test(lower)) {
    targetFeature = 'search_bar';
    expectedChanges.push('Add or wire live search input filtering items/records');
    backendFiles.forEach((f) => relevant.add(f));
  }
  if (/\b(sidebar|collapsible|collapse|drawer)\b/i.test(lower)) {
    targetFeature = 'collapsible_sidebar';
    expectedChanges.push('Add or upgrade collapsible navigation sidebar with toggle state');
  }
  if (/\b(chart|analytics|graph|report|department)\b/i.test(lower)) {
    targetFeature = 'analytics_reporting';
    expectedChanges.push('Add analytics metrics or visual chart summary');
    backendFiles.forEach((f) => relevant.add(f));
  }
  if (/\b(responsive|mobile|grid|layout|button|spacing|font)\b/i.test(lower) && expectedChanges.length === 0) {
    targetFeature = 'layout_responsive_polish';
    expectedChanges.push('Adjust responsive CSS layout, spacing, or controls');
  }

  if (expectedChanges.length === 0) {
    expectedChanges.push(
      primaryIntent === 'CREATE'
        ? 'Synthesize complete application files, tests, and documentation'
        : 'Apply targeted modifications preserving existing workspace modules'
    );
  }

  const relevantFiles = relevant.size > 0 ? Array.from(relevant) : files.slice(0, 8);
  const requiredTools = ['workspace_file_read', 'workspace_file_write', 'verification_suite_runner'];
  return { targetFeature, relevantFiles, expectedChanges, requiredTools };
}

export function classifyTaskIntent(
  goal,
  {
    projectLabel = '',
    projectDescription = '',
    existingFiles = [],
    priorTasks = [],
    simulateFailure = false,
  } = {}
) {
  const cleanGoal = String(goal || '').trim();
  const lower = cleanGoal.toLowerCase();
  const files = Array.isArray(existingFiles) ? existingFiles : [];
  const hasExistingDocs = files.some(
    (f) => f === 'docs/ARCHITECTURE.md' || f === 'docs/architecture/ARCHITECTURE.md' || f.startsWith('docs/')
  );
  const hasSourceFiles = files.some(
    (f) =>
      /\.(html|css|js|jsx|mjs|ts|tsx|py|go|rs|java|sql)$/i.test(f) &&
      !f.startsWith('docs/')
  );

  const isExplain = EXPLAIN_INTENT_RE.test(lower) && !/\b(build|create|fix|change|add|modify|delete|edit)\b/i.test(lower);
  const isRun = RUN_PREVIEW_RE.test(lower) && !/\b(build|create\s+(?:a|an|new)|redesign|change|add)\b/i.test(lower);
  const isTest = TEST_ONLY_RE.test(lower) && !/\b(build|create\s+(?:a|an|new)|add\s+feature|change|restyle)\b/i.test(lower);

  const hasArchVerb = ARCH_VERB_RE.test(lower);
  const hasArchNoun = ARCH_NOUN_RE.test(lower);
  const explicitArchPhrase =
    /\b(create|design|plan|prepare|generate|draft|analyse|analyze|update|revise|refresh|write)\s+(?:the\s+|a\s+|an\s+|my\s+|complete\s+|technical\s+|system\s+|updated\s+|existing\s+)*(?:architecture|system\s+design|technical\s+design|project\s+structure|folder\s+structure|blueprint|requirements|diagrams?|readme)\b/i.test(
      lower
    ) ||
    /\b(analyse|analyze)\s+(?:my\s+|the\s+|this\s+)?project\b.*\b(design|architecture|plan|structure|requirements)\b/i.test(
      lower
    );

  const isArchitectureIntent =
    !isExplain &&
    !isRun &&
    !isTest &&
    (explicitArchPhrase || (hasArchVerb && hasArchNoun) || /\barchitecture\b/i.test(lower));
  const isUpdateIntent =
    isArchitectureIntent &&
    (ARCH_UPDATE_RE.test(lower) || (hasExistingDocs && /\b(latest|new|change|add|remove|based\s+on)\b/i.test(lower)));

  const wantsFromScratch = /\b(from\s+scratch|rebuild\s+entire|rewrite\s+from\s+scratch|brand\s+new\s+app)\b/i.test(lower);
  const isFix = FIX_INTENT_RE.test(lower) && !isExplain && !isTest;
  const isImprove = /\b(colorful|attractive|vibrant|prettier|beautiful|improve|enhance|polish|clean\s*up|modernize)\b/i.test(lower);
  const isConfigure = CONFIGURE_RE.test(lower);
  const isDelete = /\b(delete|remove)\b/i.test(lower) && !isExplain;

  const wantsCodeBuild =
    !isExplain &&
    !isRun &&
    !isTest &&
    CODE_BUILD_RE.test(lower) &&
    !(
      /\b(create|design|plan|prepare|generate|update|revise)\b/i.test(lower) &&
      /\b(architecture|project\s+structure|system\s+design|readme|requirements|documentation|blueprint)\b/i.test(lower) &&
      !/\b(also\s+(?:build|implement|write\s+code)|and\s+(?:build|implement|code|develop)|index\.html|playable|deploy|drop|fix|debug|bug)\b/i.test(
        lower
      )
    );

  const informalFollowUpVerb =
    hasSourceFiles &&
    !isArchitectureIntent &&
    !isExplain &&
    !isRun &&
    !isTest &&
    !wantsFromScratch &&
    !/\b(deploy|drop\s+production|truncate)\b/i.test(lower) &&
    (CODE_EDIT_RE.test(lower) ||
      isFix ||
      isImprove ||
      isConfigure ||
      (isDelete && DELETE_SCOPED_RE.test(lower)) ||
      /^\s*(also|now|then|please|can\s+you|make|put|set|give|turn|hide|show|move|resize|align)\b/i.test(lower));

  const explicitFullAppRewrite =
    /\b(build|create)\s+(?:a|an|the)\s+(?:new\s+|simple\s+|modern\s+)?[a-z\s]{2,35}(?:app|application|portal|system|game|website|tracker)\b/i.test(
      lower
    ) && !CODE_EDIT_RE.test(lower);

  const wantsCodeEdit = Boolean(informalFollowUpVerb && !explicitFullAppRewrite);
  const isAuditOnly =
    AUDIT_ONLY_RE.test(lower) && !wantsCodeBuild && !wantsCodeEdit && !isArchitectureIntent && !isExplain && !isRun && !isTest;

  let intentType = 'implementation';
  let primaryIntent = 'CREATE';

  if (isExplain) {
    intentType = 'explain';
    primaryIntent = 'EXPLAIN';
  } else if (isRun) {
    intentType = 'run_preview';
    primaryIntent = 'RUN';
  } else if (isTest) {
    intentType = 'test_suite';
    primaryIntent = 'TEST';
  } else if (isArchitectureIntent && (wantsCodeBuild || wantsCodeEdit)) {
    intentType = 'architecture_and_build';
    primaryIntent = 'CREATE';
  } else if (wantsCodeEdit) {
    intentType = 'code_edit';
    if (isFix) primaryIntent = 'FIX';
    else if (isImprove) primaryIntent = 'IMPROVE';
    else if (isConfigure) primaryIntent = 'CONFIGURE';
    else if (isDelete) primaryIntent = 'DELETE';
    else if (/^\s*(also|now|then)\b/i.test(lower)) primaryIntent = 'FOLLOW-UP';
    else primaryIntent = 'MODIFY';
  } else if (isUpdateIntent) {
    intentType = 'architecture_update';
    primaryIntent = 'MODIFY';
  } else if (isArchitectureIntent) {
    intentType = 'architecture_design';
    primaryIntent = 'CREATE';
  } else if (isAuditOnly) {
    intentType = 'audit_review';
    primaryIntent = 'EXPLAIN';
  } else if (isFix) {
    intentType = hasSourceFiles ? 'code_edit' : 'implementation';
    primaryIntent = 'FIX';
  } else if (isConfigure) {
    intentType = hasSourceFiles ? 'code_edit' : 'implementation';
    primaryIntent = 'CONFIGURE';
  } else if (isDelete) {
    intentType = hasSourceFiles ? 'code_edit' : 'implementation';
    primaryIntent = 'DELETE';
  }

  let selectedAgents;
  if (intentType === 'explain' || (isAuditOnly && !simulateFailure)) {
    selectedAgents = ['planner', 'researcher', 'reviewer', 'memory'];
  } else if (intentType === 'run_preview') {
    selectedAgents = ['planner', 'tester', 'reviewer', 'memory'];
  } else if (intentType === 'test_suite') {
    selectedAgents = ['planner', 'tester', 'debugger', 'reviewer', 'memory'];
  } else if (isArchitectureIntent && !wantsCodeBuild && !simulateFailure) {
    selectedAgents = ['planner', 'researcher', 'architect', 'reviewer', 'memory'];
  } else {
    selectedAgents = ['planner', 'researcher', 'architect', 'developer', 'tester', 'debugger', 'reviewer', 'memory'];
  }

  const labelNorm = String(projectLabel || '').trim().toLowerCase();
  const descClean = String(projectDescription || '').trim();
  const priorText = (Array.isArray(priorTasks) ? priorTasks : [])
    .map((t) => (typeof t === 'string' ? t : t?.original_task || ''))
    .join(' ');
  const combinedContext = `${cleanGoal} ${projectLabel} ${descClean} ${priorText}`.trim();
  const hasDomainClues =
    inferDomainKeywordsPresent(combinedContext) ||
    descClean.length >= 18 ||
    hasSourceFiles ||
    hasExistingDocs ||
    (!GENERIC_PROJECT_NAMES.has(labelNorm) && labelNorm.length >= 4);

  const clarificationQuestions = [];
  if (isArchitectureIntent && !hasDomainClues) {
    clarificationQuestions.push(
      'What primary problem does this project solve and who are its target users/roles?',
      'Which core workflows or features must be supported in v1 (e.g., frontend-only interactive UI vs backend API + persistent database)?',
      'Are there required technology, deployment, or compliance constraints we should optimize for?'
    );
  }

  const requiresApproval = APPROVAL_RISK_RE.test(lower);
  const details = inferTargetFeatureAndFiles(lower, files, primaryIntent);

  return {
    intentType,
    primaryIntent,
    targetFeature: details.targetFeature,
    relevantFiles: details.relevantFiles,
    expectedChanges: details.expectedChanges,
    requiredTools: details.requiredTools,
    requiresApproval,
    confidence: intentType === 'implementation' && !hasSourceFiles ? 0.91 : 0.95,
    reasoning: `Classified as ${primaryIntent} (${intentType}) targeting "${details.targetFeature}" across ${files.length} existing workspace file(s).`,
    classificationSource: 'heuristic',
    isArchitectureIntent,
    isUpdateIntent,
    wantsCodeBuild,
    wantsCodeEdit,
    isAuditOnly,
    hasExistingDocs,
    hasSourceFiles,
    needsClarification: clarificationQuestions.length > 0,
    clarificationQuestions,
    selectedAgents,
  };
}

export async function classifyTaskIntentWithLLM({
  goal,
  projectContext = {},
  ollamaConfig = {},
  baseIntent = null,
}) {
  const heuristic =
    baseIntent ||
    classifyTaskIntent(goal, {
      projectLabel: projectContext.projectLabel || '',
      projectDescription: projectContext.projectDescription || '',
      existingFiles: projectContext.existingFiles || [],
      priorTasks: projectContext.priorTasks || [],
    });

  const baseUrl = String(ollamaConfig.ollama_base_url || '').trim().replace(/\/+$/, '');
  const model = String(ollamaConfig.model || 'qwen3:4b').trim();
  if (!baseUrl || !/^https?:\/\//i.test(baseUrl)) {
    return heuristic;
  }

  try {
    const probeCtrl = new AbortController();
    const probeTimer = setTimeout(() => probeCtrl.abort(), 900);
    const tagsRes = await fetch(`${baseUrl}/api/tags`, { signal: probeCtrl.signal });
    clearTimeout(probeTimer);
    if (!tagsRes.ok) return heuristic;

    const chatCtrl = new AbortController();
    const chatTimer = setTimeout(() => chatCtrl.abort(), 4500);
    const sysPrompt =
      'You are VOIDWALKER Intent Classifier. Return STRICT JSON only with keys: ' +
      'primary_intent (one of CREATE, MODIFY, FIX, IMPROVE, EXPLAIN, RUN, TEST, DELETE, CONFIGURE, FOLLOW-UP), ' +
      'target_feature (snake_case string), expected_changes (array of 1-3 short strings), ' +
      'requires_approval (boolean, true ONLY for production deploy or destructive wipe/drop), reasoning (short sentence).';
    const userPrompt = JSON.stringify({
      instruction: goal,
      project_name: projectContext.projectLabel || '',
      has_source_files: Boolean(heuristic.hasSourceFiles),
      existing_files: (projectContext.existingFiles || []).slice(0, 20),
      preview_status: projectContext.previewStatus || 'stopped',
      heuristic_guess: heuristic.primaryIntent,
    });

    const chatRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: chatCtrl.signal,
      body: JSON.stringify({
        model,
        stream: false,
        format: 'json',
        options: { temperature: 0.1 },
        messages: [
          { role: 'system', content: sysPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });
    clearTimeout(chatTimer);
    if (!chatRes.ok) return heuristic;

    const payload = await chatRes.json();
    const rawContent = String(payload?.message?.content || payload?.response || '').trim();
    const parsed = JSON.parse(rawContent);
    const validIntents = new Set(['CREATE', 'MODIFY', 'FIX', 'IMPROVE', 'EXPLAIN', 'RUN', 'TEST', 'DELETE', 'CONFIGURE', 'FOLLOW-UP']);
    const llmPrimary = validIntents.has(String(parsed?.primary_intent || '').toUpperCase())
      ? String(parsed.primary_intent).toUpperCase()
      : heuristic.primaryIntent;

    let mergedIntentType = heuristic.intentType;
    if (llmPrimary === 'EXPLAIN') mergedIntentType = 'explain';
    else if (llmPrimary === 'RUN') mergedIntentType = 'run_preview';
    else if (llmPrimary === 'TEST') mergedIntentType = 'test_suite';
    else if (['MODIFY', 'IMPROVE', 'FIX', 'FOLLOW-UP', 'CONFIGURE', 'DELETE'].includes(llmPrimary) && heuristic.hasSourceFiles && !heuristic.isArchitectureIntent) {
      mergedIntentType = 'code_edit';
    }

    return {
      ...heuristic,
      primaryIntent: llmPrimary,
      intentType: mergedIntentType,
      targetFeature: typeof parsed?.target_feature === 'string' && parsed.target_feature.trim()
        ? parsed.target_feature.trim()
        : heuristic.targetFeature,
      expectedChanges: Array.isArray(parsed?.expected_changes) && parsed.expected_changes.length
        ? parsed.expected_changes.slice(0, 4).map((x) => String(x))
        : heuristic.expectedChanges,
      requiresApproval: Boolean(heuristic.requiresApproval || parsed?.requires_approval === true),
      reasoning: typeof parsed?.reasoning === 'string' && parsed.reasoning.trim()
        ? parsed.reasoning.trim()
        : heuristic.reasoning,
      classificationSource: 'ollama_llm',
    };
  } catch {
    return heuristic;
  }
}

export function selectAutonomousAgents(goal, options = {}) {
  return classifyTaskIntent(goal, options).selectedAgents;
}

export function analyzeProjectDomain(
  goal,
  projectLabel = '',
  projectDescription = '',
  existingFiles = [],
  priorTasks = [],
  modificationFeedback = ''
) {
  const priorText = (Array.isArray(priorTasks) ? priorTasks : [])
    .map((t) => (typeof t === 'string' ? t : t?.original_task || ''))
    .join(' ');
  const combined = `${goal || ''} ${projectLabel || ''} ${projectDescription || ''} ${priorText} ${modificationFeedback || ''}`.trim();
  const lower = combined.toLowerCase();
  const files = Array.isArray(existingFiles) ? existingFiles : [];

  const explicitFrontendOnly = /\b(frontend[\s-]*only|no\s+backend|without\s+(?:a\s+)?backend|client[\s-]*side\s+only|static\s+(?:web|site|page|app)|pure\s+html)\b/.test(
    lower
  );
  const explicitBackend =
    !explicitFrontendOnly &&
    /\b(fastapi|flask|django|express|backend|rest\s*api|graphql|microservice|server-side|server\s+api)\b/.test(lower);

  const isTicTacToe = /\b(tic[\s-]*tac[\s-]*toe|tictactoe|noughts\s*and\s*crosses)\b/.test(lower);
  const isBrowserGame =
    isTicTacToe || /\b(browser\s*game|chess|snake|puzzle|minesweeper|sudoku|wordle|memory\s*game)\b/.test(lower);

  const hasStaticHtmlWorkspace =
    files.includes('index.html') &&
    !files.some((f) => f.endsWith('.py') || f.endsWith('server.ts') || f.endsWith('server.js'));

  const isStaticFrontendOnly =
    !explicitBackend &&
    (explicitFrontendOnly ||
      isBrowserGame ||
      /\b(html|css|static\s*web|landing\s*page|client-side|browser\s*app|localstorage|portfolio)\b/.test(lower) ||
      hasStaticHtmlWorkspace);

  const isAttendance = /\b(attendance|faculty|student|classroom|roster|lecture|roll\s*call)\b/.test(lower);
  const isTaskMgr = /\b(task|todo|kanban|issue|project\s*management)\b/.test(lower);
  const isManagementSystem =
    /\b(management\s*system|portal|crm|erp|inventory|hospital|clinic|library|booking|payroll|saas)\b/.test(lower);

  const explicitDb = /\b(database|sql|sqlite|postgres|postgresql|mysql|mongodb|prisma|drizzle|orm|schema|table|records|attendance|inventory|crm|erp|tracker)\b/.test(
    lower
  );

  let needsDatabase = Boolean(
    !explicitFrontendOnly &&
      !isBrowserGame &&
      !(lower.includes('localstorage') && !explicitBackend) &&
      (explicitDb || isManagementSystem || isAttendance)
  );
  if (
    !explicitFrontendOnly &&
    (files.some((f) => f.endsWith('.db') || f.endsWith('.sql')) || files.includes('student_attendance.py'))
  ) {
    needsDatabase = true;
  }

  const isPythonCliOnly = /\b(python\s*cli|sqlite\s*script|local\s*module|cli\s*tool)\b/.test(lower);
  const needsBackendApi = Boolean(
    !explicitFrontendOnly &&
      !isBrowserGame &&
      (explicitBackend ||
        (needsDatabase && !isPythonCliOnly) ||
        (/\b(api|auth|login|portal|saas|management\s*system|attendance)\b/.test(lower) && !isStaticFrontendOnly))
  );

  if (needsBackendApi && explicitDb) {
    needsDatabase = true;
  }

  const effectiveStaticFrontendOnly = isStaticFrontendOnly && !needsBackendApi && !needsDatabase;

  let domainKind = 'general_app';
  let title = projectLabel || 'Application Architecture';
  let stack;
  let architectureStyle;

  if (isTicTacToe) {
    domainKind = 'tic_tac_toe';
    title = projectLabel || 'Tic-Tac-Toe Web Game';
    architectureStyle = 'Client-Side Standalone Web Application (Event-Driven Game Loop)';
    stack = {
      frontend: 'HTML5, CSS3 (Responsive 3x3 CSS Grid), Vanilla ES6+ JavaScript',
      backend: 'None (100% client-side browser execution)',
      database: 'None (in-memory round board, turn state, and session scoreboard)',
      testing: 'DOM interaction checks, win/draw 8-line matrix tests, and Live Preview verification',
      deployment: 'Static HTTP serving / VOIDWALKER Live Preview',
    };
  } else if (effectiveStaticFrontendOnly) {
    domainKind = 'frontend_only';
    title = projectLabel || 'Frontend Web Application';
    architectureStyle = 'Client-Side Single-Page / Static Frontend Architecture';
    stack = {
      frontend: files.some((f) => f.endsWith('.tsx') || f.endsWith('.ts')) || /\breact|vite\b/.test(lower)
        ? 'React 18 + TypeScript + Tailwind CSS (Vite static bundle)'
        : 'HTML5, CSS3, Vanilla ES6+ JavaScript',
      backend: 'None (frontend-only client architecture)',
      database: lower.includes('localstorage')
        ? 'Browser LocalStorage (client-side state persistence)'
        : 'None (in-memory UI state)',
      testing: 'Component/DOM unit checks, responsive layout validation, and static asset integrity',
      deployment: 'Static CDN / Nginx / VOIDWALKER Live Preview',
    };
  } else if (isAttendance && !explicitBackend && isPythonCliOnly) {
    domainKind = 'attendance_cli';
    title = projectLabel || 'Faculty & Student Attendance Engine';
    architectureStyle = 'Modular Python Domain Service + Embedded Relational Store';
    stack = {
      frontend: 'CLI / Python Service Interface (`AttendanceManager`)',
      backend: 'Python 3.12 modular domain service with salted credential hashing',
      database: 'SQLite 3 with foreign keys, composite uniqueness constraints, and indexes',
      testing: 'Automated unittest/pytest verification (`test_student_attendance.py`)',
      deployment: 'Local Python runtime / containerized batch runner',
    };
  } else if (isAttendance) {
    domainKind = 'faculty_attendance';
    title = projectLabel || 'Faculty Attendance Management System';
    architectureStyle = 'Layered Full-Stack Web Architecture (SPA + REST API + Relational Database)';
    stack = {
      frontend: 'React 18 + TypeScript + Vite + Tailwind CSS',
      backend: 'Python FastAPI (Pydantic schema validation, JWT/RBAC role middleware)',
      database: 'PostgreSQL / SQLite (Normalized Relational Schema with Foreign Keys & Audit Indexes)',
      testing: 'Pytest API contract + DB integrity suite, frontend component & RBAC role tests',
      deployment: 'Reverse-proxied Frontend Static Assets + FastAPI ASGI Service + Managed SQL Store',
    };
  } else if (needsBackendApi || needsDatabase) {
    domainKind = isTaskMgr ? 'task_management' : 'fullstack_system';
    title = projectLabel || (isTaskMgr ? 'Task Management System' : 'Full-Stack Web Application');
    architectureStyle = needsBackendApi && needsDatabase
      ? 'Layered API-First Web Architecture (Frontend + REST API + Persistent DB)'
      : 'Modular Service & Persistence Architecture';
    stack = {
      frontend: /\b(cli|python\s+module)\b/.test(lower)
        ? 'CLI / Terminal Client'
        : 'React 18 + TypeScript + Tailwind CSS',
      backend: needsBackendApi ? 'Python FastAPI / Node Express REST API Service' : 'Modular Domain Controller',
      database: needsDatabase ? 'PostgreSQL / SQLite Relational Database (Parameterized SQL)' : 'Workspace JSON / In-Memory State',
      testing: 'Unit tests, boundary validation tests, API schema contracts, and integration checks',
      deployment: 'Docker / ASGI or Node HTTP server behind reverse proxy',
    };
  } else {
    domainKind = 'modular_app';
    title = projectLabel || 'Modular Application Workspace';
    architectureStyle = 'Modular Component & State Architecture';
    stack = {
      frontend: /\b(cli|python)\b/.test(lower) ? 'Python CLI / Standard Output Interface' : 'HTML5 / CSS3 / Modular JavaScript or React',
      backend: 'Modular Application Controller',
      database: 'Local Workspace State (JSON / In-Memory)',
      testing: 'Unit assertions, empty/malformed input boundary checks, and smoke validation',
      deployment: 'Local execution runtime / Workspace preview',
    };
  }

  return {
    domainKind,
    title: String(title || 'Project Workspace').trim(),
    goal: String(goal || '').trim(),
    description: String(projectDescription || '').trim(),
    modificationFeedback: String(modificationFeedback || '').trim(),
    needsBackendApi,
    needsDatabase,
    isStaticFrontendOnly: effectiveStaticFrontendOnly,
    isTicTacToe,
    isAttendance,
    isTaskMgr,
    architectureStyle,
    stack,
    existingFiles: files,
  };
}

function buildDomainProfile(domain) {
  const { domainKind, title, needsBackendApi, needsDatabase, isStaticFrontendOnly } = domain;

  if (domainKind === 'tic_tac_toe') {
    return {
      problemStatement:
        `Provide an instant, zero-setup, responsive two-player Tic-Tac-Toe game in the browser with deterministic win/draw detection, clear turn visibility, and one-click round resets without unnecessary server or database complexity.`,
      roles: [
        { role: 'Player X / Player O (Local Players)', access: 'Click empty board cells on alternating turns, view live win/draw status, reset round or reset session scores.' },
      ],
      features: [
        '3x3 interactive accessible game grid (`index.html` + `styles.css`)',
        'Deterministic alternating turn controller (`X` and `O`) in `app.js`',
        'Automatic evaluation of all 8 winning line combinations (`WIN_LINES`) plus 9-cell draw detection',
        'Winning-cell visual highlight and round lock once game concludes',
        'Session scoreboard (`X Wins`, `O Wins`, `Draws`) and non-destructive `New Round` / `Reset Scores` actions',
      ],
      businessRules: [
        'BR-1: Only empty cells (`board[index] === null`) may be claimed while the round status is `active`.',
        'BR-2: Turn switches strictly `X -> O -> X` only after a valid unoccupied move that does not end the round.',
        'BR-3: Win detection checks `[0,1,2]`, `[3,4,5]`, `[6,7,8]`, `[0,3,6]`, `[1,4,7]`, `[2,5,8]`, `[0,4,8]`, `[2,4,6]` immediately after every move.',
        'BR-4: If all 9 cells are filled with no winning triple, round state transitions to `draw` and blocks further cell clicks until reset.',
      ],
      functionalRequirements: [
        '**FR-1 Board Rendering**: Render a 3x3 interactive grid displaying cell ownership (`X`, `O`, or empty) and accessible ARIA labels.',
        '**FR-2 Turn & Move Validation**: Accept clicks only on unoccupied active cells and reject invalid/post-game clicks cleanly.',
        '**FR-3 Win & Draw Engine**: Compute round outcome in `O(1)` (`checkWinner()`) after each move and highlight the winning triple.',
        '**FR-4 Scoreboard & Reset**: Maintain session scores across rounds and support both New Round and full Score Reset.',
      ],
      nonFunctionalRequirements: [
        '**NFR-1 Responsiveness**: Sub-16ms DOM state updates and mobile-friendly viewport grid scaling.',
        '**NFR-2 Zero Backend Overhead**: Run completely offline/standalone in any modern browser or VOIDWALKER Live Preview.',
        '**NFR-3 Safety**: Use safe DOM text updates (`textContent`) without `innerHTML` script injection risks.',
        '**NFR-4 Maintainability**: Keep markup (`index.html`), presentation (`styles.css`), and game engine (`app.js`) cleanly decoupled.',
      ],
      constraints: [
        'No external database or backend API server required.',
        'Must serve cleanly over static HTTP and VOIDWALKER embedded Live Preview.',
      ],
      integrations: ['None required (self-contained browser runtime).'],
      modules: [
        { name: 'index.html', purpose: 'Semantic 3x3 board layout, turn banner, scoreboard counters, and control buttons', inputs: 'Browser navigation', outputs: 'DOM mount nodes (`#board`, `#status`, `#scores`)', deps: '`styles.css`, `app.js`' },
        { name: 'styles.css', purpose: 'Grid geometry, `X`/`O` token accents, winning-cell glow, responsive mobile breakpoints', inputs: 'CSS classes (`cell--x`, `cell--o`, `cell--win`)', outputs: 'Styled UI surface', deps: 'None' },
        { name: 'app.js (Game Engine)', purpose: 'Game state machine (`board`, `turn`, `active`, `scores`), `handleCellClick`, `checkWinner`, `resetRound`', inputs: 'Pointer/keyboard cell events, reset clicks', outputs: 'Updated DOM state & win/draw announcements', deps: 'DOM APIs' },
      ],
      plannedStructure: ['index.html', 'styles.css', 'app.js'],
      endpoints: [],
      entities: [],
      workflows: [
        'Round Start -> Initialize 9 null cells, set `turn = "X"`, `active = true`, render turn status.',
        'Cell Move -> Guard `!active || board[i] !== null` -> set `board[i] = turn` -> evaluate `WIN_LINES` -> update scoreboard or toggle turn.',
        'Reset -> Clear board cells & win highlights while preserving or resetting scoreboard.',
      ],
    };
  }

  if (domainKind === 'frontend_only') {
    return {
      problemStatement:
        `Deliver a clean, responsive client-side web interface for **${title}** with modular UI state, input validation, and zero backend infrastructure overhead.`,
      roles: [
        { role: 'End User (Browser Client)', access: 'Interact with client views, submit validated forms/actions, and inspect live feedback directly in browser.' },
      ],
      features: [
        'Responsive modular frontend layout with accessible controls',
        'Client-side input validation and actionable inline error banners',
        'Deterministic UI state management and interactive filter/action controls',
        domain.stack.database.includes('LocalStorage')
          ? 'Browser LocalStorage state hydration and safe JSON serialization'
          : 'Clean in-memory client state lifecycle',
      ],
      businessRules: [
        'BR-1: All user inputs are validated client-side before mutating UI state.',
        'BR-2: Network/backend calls are strictly omitted; state remains local to the browser session.',
        'BR-3: Malformed stored state falls back gracefully to default initial UI state.',
      ],
      functionalRequirements: [
        '**FR-1 Primary UI Workflows**: Render core views and interactive user controls defined in the project objective.',
        '**FR-2 Client Validation**: Reject blank or malformed fields with inline feedback prior to state mutation.',
        '**FR-3 State Synchronization**: Keep view components synchronized immediately after every user action.',
        '**FR-4 Asset Integrity**: Resolve all CSS/JS/asset references cleanly via relative workspace paths.',
      ],
      nonFunctionalRequirements: [
        '**NFR-1 Client Performance**: Fast initial paint, minimal bundle weight, and responsive breakpoints.',
        '**NFR-2 Security**: Strict DOM sanitization/escaping; zero hardcoded API secrets or unsafe script evaluation.',
        '**NFR-3 Simplicity**: No unused server runtime, database daemon, or unnecessary external dependencies.',
        '**NFR-4 Testability**: Pure state helpers separated from DOM rendering so logic can be unit tested cleanly.',
      ],
      constraints: [
        'Strictly frontend-only architecture — backend API and external database are intentionally omitted.',
        'All assets must work cleanly inside VOIDWALKER Live Preview or static hosting.',
      ],
      integrations: ['None required (optional Web Storage API for client preferences).'],
      modules: [
        { name: 'index.html / App Entry', purpose: 'Document shell, semantic landmarks, root container', inputs: 'Browser load', outputs: 'Mounted UI tree', deps: 'Styles & script entry' },
        { name: 'UI Components / View Layer', purpose: 'Reusable cards, forms, interactive controls, status banners', inputs: 'State props & DOM events', outputs: 'Accessible rendered markup', deps: 'State Store' },
        { name: 'Client State & Validation Module', purpose: 'Pure state transitions, input guards, optional LocalStorage adapter', inputs: 'User action payloads', outputs: 'Validated next state', deps: 'Browser Storage (optional)' },
      ],
      plannedStructure: domain.stack.frontend.includes('React')
        ? ['index.html', 'package.json', 'src/App.tsx', 'src/components/', 'src/state/store.ts', 'src/styles/index.css', 'tests/app.test.ts']
        : ['index.html', 'styles.css', 'app.js', 'src/state.js', 'src/validators.js'],
      endpoints: [],
      entities: [],
      workflows: [
        'Initial Load -> Hydrate initial/LocalStorage state -> Render primary workspace UI.',
        'User Action -> Validate payload -> Apply pure state transition -> Re-render updated components.',
      ],
    };
  }

  if (domainKind === 'faculty_attendance' || domainKind === 'attendance_cli') {
    const isCli = domainKind === 'attendance_cli';
    return {
      problemStatement:
        `Replace error-prone manual attendance sheets with a reliable, auditable **${title}** that authenticates faculty members, manages student/course rosters, prevents duplicate session marking, and computes accurate per-student and per-class attendance percentages.`,
      roles: [
        { role: 'Administrator', access: 'Manage faculty accounts, courses, term calendars, student enrollments, and system-wide audit reports.' },
        { role: 'Faculty / Instructor', access: 'Authenticate securely, open class sessions, mark/update student attendance (`present`/`absent`/`late`/`excused`), and export course attendance summaries.' },
        { role: 'Student / Viewer (Optional Read-Only)', access: 'View personal attendance percentage and session-by-session history across enrolled courses.' },
      ],
      features: [
        'Role-based authentication for Administrators and Faculty with salted password hashing / JWT sessions',
        'Course, section, and student roster CRUD with enrollment mapping',
        'Class session creation (`course_id`, `session_date`, `faculty_id`) with duplicate-record upsert/uniqueness guard',
        'Bulk roster attendance marking (`present`, `absent`, `late`, `excused`) with real-time validation',
        'Attendance analytics: per-student percentage calculation, low-attendance threshold alerts (<75%), and daily class reports',
        'Immutable audit logging of attendance modifications with timestamps and actor attribution',
      ],
      businessRules: [
        'BR-1: Each `(session_id, student_id)` pair can have at most ONE active attendance record (enforced by unique constraint).',
        'BR-2: Attendance status is strictly restricted to `{"present", "absent", "late", "excused"}`.',
        'BR-3: Blank student IDs, blank names, invalid course IDs, or non-ISO dates (`YYYY-MM-DD`) are rejected with `400 ValidationError`.',
        'BR-4: Only authenticated Faculty assigned to a course (or an Admin) may mark or amend attendance for that course.',
        'BR-5: Attendance rate = `round(((present + late_weight) / total_sessions) * 100, 2)` with zero-division guard returning `0.0%` when total sessions = 0.',
      ],
      functionalRequirements: [
        '**FR-1 Faculty Authentication & RBAC**: Authenticate faculty/admin users securely and protect roster and marking endpoints.',
        '**FR-2 Roster & Course Management**: Create/list courses, register students with unique `student_code`, and map enrollments.',
        '**FR-3 Session Attendance Marking**: Open dated class sessions and record/update status for enrolled students atomically.',
        '**FR-4 Attendance Reporting & Alerts**: Generate student attendance percentage reports, daily class sheets, and below-threshold warnings.',
        '**FR-5 Audit Trail**: Record who created or modified an attendance status and when.',
      ],
      nonFunctionalRequirements: [
        '**NFR-1 Data Integrity & SQL Safety**: Parameterized queries only, foreign-key enforcement, and atomic transactions for bulk roll-calls.',
        '**NFR-2 Security**: Salted SHA-256 / bcrypt password hashes, signed tokens, and strict RBAC authorization checks.',
        '**NFR-3 Performance**: Indexed lookups on `(student_id, session_id)` and `(course_id, session_date)` keeping roll-call reads < 100ms.',
        '**NFR-4 Reliability & Testability**: Graceful `400/401/403/404` responses and automated unit + integration coverage.',
      ],
      constraints: [
        'Must prevent duplicate attendance rows for the same student and class session.',
        'All persistence queries must be parameterized to prevent SQL injection.',
      ],
      integrations: [
        'Optional CSV export utility for Registrar / Academic Office spreadsheets.',
        'Optional SMTP / Notification webhook for low-attendance threshold alerts.',
      ],
      modules: isCli
        ? [
            { name: 'student_attendance.py (`AttendanceManager`)', purpose: 'Faculty auth, student registration, session attendance marking, and percentage reporting', inputs: 'Faculty credentials, student info, ISO dates, statuses', outputs: 'Structured dicts/lists & SQLite persistence', deps: '`sqlite3`, `hashlib`, `re`' },
            { name: 'schema / DB initializer', purpose: 'Creates normalized tables (`teachers`, `students`, `attendance`) with FK & unique constraints', inputs: 'SQLite path', outputs: 'Initialized relational schema', deps: '`sqlite3`' },
            { name: 'test_student_attendance.py', purpose: 'Automated verification of auth, CRUD, blank-ID guards, duplicate handling, and math', inputs: 'Temp SQLite DB', outputs: 'Pass/fail assertions', deps: '`unittest` / `pytest`' },
          ]
        : [
            { name: 'Frontend SPA (`frontend/src/`)', purpose: 'Faculty dashboard, course roster view, one-click roll-call grid, and attendance analytics charts', inputs: 'Faculty clicks, filters, login credentials', outputs: 'Authenticated JSON API requests & interactive UI', deps: 'REST API Client' },
            { name: 'Auth & RBAC Middleware (`backend/auth.py`)', purpose: 'Credential verification, token issuance, role guard (`admin` / `faculty` / `student`)', inputs: 'Bearer token / login form', outputs: 'Authenticated principal context or `401/403`', deps: 'Users Repository' },
            { name: 'API Router (`backend/routes/`)', purpose: 'Typed REST endpoints for courses, students, sessions, marking, and reports', inputs: 'HTTP JSON payloads & query params', outputs: 'Validated Pydantic responses', deps: 'Attendance Service' },
            { name: 'Attendance Domain Service (`backend/services/`)', purpose: 'Enforces business rules, bulk session transaction, attendance percentage math, threshold alerts', inputs: 'Validated DTOs', outputs: 'Domain summaries & audit records', deps: 'DB Repository' },
            { name: 'Database Repository (`backend/db/`)', purpose: 'Parameterized SQL queries, migrations, and connection pooling', inputs: 'Entity IDs & records', outputs: 'Persisted rows', deps: 'PostgreSQL / SQLite' },
          ],
      plannedStructure: isCli
        ? ['student_attendance.py', 'test_student_attendance.py']
        : [
            'frontend/src/pages/LoginPage.tsx',
            'frontend/src/pages/FacultyDashboard.tsx',
            'frontend/src/pages/MarkAttendancePage.tsx',
            'frontend/src/pages/ReportsPage.tsx',
            'backend/app/main.py',
            'backend/app/auth.py',
            'backend/app/models.py',
            'backend/app/routes/attendance.py',
            'backend/app/services/attendance_service.py',
            'backend/app/db/schema.sql',
            'tests/test_attendance_api.py',
          ],
      endpoints: isCli
        ? []
        : [
            { path: '/api/health', method: 'GET', purpose: 'Service and DB readiness probe', err: '`503` if DB unreachable' },
            { path: '/api/auth/login', method: 'POST', purpose: 'Verify faculty/admin credentials and issue token', err: '`401` on invalid credentials' },
            { path: '/api/courses', method: 'GET / POST', purpose: 'List assigned courses or create a new course', err: '`400` on validation error, `403` if unauthorized' },
            { path: '/api/courses/{course_id}/students', method: 'GET / POST', purpose: 'View enrolled roster or register/enroll a student', err: '`404` if course missing, `409` on duplicate student code' },
            { path: '/api/sessions', method: 'POST', purpose: 'Start or retrieve a dated class session for roll call', err: '`400` on invalid date format' },
            { path: '/api/sessions/{session_id}/attendance', method: 'PUT', purpose: 'Bulk submit or update student statuses (`present`/`absent`/`late`/`excused`)', err: '`400` on invalid status enum' },
            { path: '/api/reports/student/{student_id}', method: 'GET', purpose: 'Return cumulative sessions, present count, and attendance %', err: '`404` if student not found' },
            { path: '/api/reports/course/{course_id}', method: 'GET', purpose: 'Return daily session summary & low-attendance (<75%) alerts', err: '`404` if course not found' },
          ],
      entities: [
        { name: 'FACULTY', pk: 'faculty_id', fields: ['faculty_id (PK)', 'employee_code (UNIQUE)', 'full_name', 'email (UNIQUE)', 'password_hash', 'role', 'created_at'], rels: '1:N with COURSES, ATTENDANCE_SESSIONS' },
        { name: 'COURSES', pk: 'course_id', fields: ['course_id (PK)', 'course_code (UNIQUE)', 'title', 'department', 'faculty_id (FK)', 'semester'], rels: '1:N with ENROLLMENTS, ATTENDANCE_SESSIONS' },
        { name: 'STUDENTS', pk: 'student_id', fields: ['student_id (PK)', 'student_code (UNIQUE)', 'full_name', 'email', 'department', 'created_at'], rels: '1:N with ENROLLMENTS, ATTENDANCE_RECORDS' },
        { name: 'ENROLLMENTS', pk: 'enrollment_id', fields: ['enrollment_id (PK)', 'course_id (FK)', 'student_id (FK)', 'enrolled_at'], rels: 'Unique `(course_id, student_id)`' },
        { name: 'ATTENDANCE_SESSIONS', pk: 'session_id', fields: ['session_id (PK)', 'course_id (FK)', 'faculty_id (FK)', 'session_date', 'topic', 'created_at'], rels: 'Unique `(course_id, session_date)`' },
        { name: 'ATTENDANCE_RECORDS', pk: 'record_id', fields: ['record_id (PK)', 'session_id (FK)', 'student_id (FK)', 'status', 'marked_by (FK)', 'updated_at'], rels: 'Unique `(session_id, student_id)`' },
      ],
      workflows: [
        'Faculty Login -> Validate email & password hash -> Issue role-scoped JWT -> Load assigned courses.',
        'Mark Roll Call -> Open/create `ATTENDANCE_SESSION` for `(course_id, date)` -> Submit bulk student statuses -> DB transaction enforces enum + uniqueness -> Log audit event -> Return updated attendance percentages.',
        'Generate Report -> Aggregate `ATTENDANCE_RECORDS` grouped by student & session -> Flag students below 75% threshold.',
      ],
    };
  }

  // General Full-Stack / Task Management / Modular Application
  const domainNoun = domain.isTaskMgr ? 'Task' : 'WorkspaceRecord';
  return {
    problemStatement:
      `Provide a structured, verifiable software architecture for **${title}** that aligns directly with the project objective: ${domain.description || domain.goal}.`,
    roles: needsBackendApi
      ? [
          { role: 'Standard User / Member', access: 'Create, inspect, update, and filter domain records within authorized workspaces.' },
          { role: 'Administrator / Maintainer', access: 'Configure system policies, manage permissions, and audit operational history.' },
        ]
      : [
          { role: 'Operator / User', access: 'Execute primary workflows and verify structured outputs inside the application.' },
        ],
    features: [
      `Core domain workflow aligned with: ${domain.goal || title}`,
      'Deterministic input validation rejecting empty, whitespace-only, or malformed payloads',
      needsBackendApi ? 'Typed REST API contracts with consistent JSON error envelopes' : 'Clean internal controller interfaces',
      needsDatabase ? 'Persistent relational storage with referential integrity & indexing' : 'Clean state management & structured updates',
      'Automated test coverage across positive paths and boundary failures',
    ],
    businessRules: [
      'BR-1: Every required identifier or text field must be trimmed and non-empty prior to persistence.',
      'BR-2: State transitions preserve consistent timestamps (`created_at`, `updated_at`) and audit visibility.',
      'BR-3: Invalid requests fail fast with explicit, actionable error details without partial writes.',
    ],
    functionalRequirements: [
      `**FR-1 Core Domain Workflow**: Support full lifecycle operations for ${domainNoun} records matching project objectives.`,
      '**FR-2 Strict Input Validation**: Reject blank, missing, or out-of-range fields cleanly.',
      '**FR-3 State Synchronization**: Keep client views and underlying state/persistence consistent across updates.',
      needsDatabase
        ? '**FR-4 Persistent Storage**: Persist records reliably with filtering, sorting, and lookup by unique ID.'
        : '**FR-4 Interactive State Controls**: Provide responsive actions, clear feedback, and safe resets.',
      ...(needsBackendApi
        ? ['**FR-5 HTTP API Contracts**: Expose versioned REST endpoints returning predictable status codes and JSON payloads.']
        : []),
    ],
    nonFunctionalRequirements: [
      '**NFR-1 Security & Confinement**: Prevent SQL injection (parameterized queries), XSS, path traversal, and secret exposure.',
      '**NFR-2 Reliability**: Handle missing records, timeouts, and validation errors gracefully without crashes or 502s.',
      '**NFR-3 Maintainability**: Separate presentation/UI, API routing, domain logic, and persistence cleanly.',
      '**NFR-4 Testability**: Design pure domain functions and API handlers for deterministic unit & integration testing.',
    ],
    constraints: [
      'Workspace files remain strictly isolated within the target project directory.',
      needsDatabase ? 'All database mutations execute through parameterized queries.' : 'Avoid introducing unused database dependencies.',
    ],
    integrations: needsBackendApi
      ? ['Optional webhook/notification event emitter on state change (disabled unless configured).']
      : ['None required.'],
    modules: [
      { name: 'Presentation / Interface Layer', purpose: 'User views, forms, and input capture / CLI parsing', inputs: 'User interactions', outputs: 'Normalized action payloads', deps: 'Controller / API Client' },
      ...(needsBackendApi
        ? [{ name: 'API Router & Validation', purpose: 'HTTP routing, payload schema checks, status serialization', inputs: 'HTTP JSON requests', outputs: 'Typed JSON responses', deps: 'Domain Service' }]
        : []),
      { name: 'Core Domain Service', purpose: 'Business rules, state transitions, validation guards', inputs: 'Validated DTOs', outputs: 'Domain results / errors', deps: needsDatabase ? 'Persistence Layer' : 'State Store' },
      ...(needsDatabase
        ? [{ name: 'Database Repository', purpose: 'Parameterized CRUD queries, transactions, schema initialization', inputs: 'Domain entities', outputs: 'Rows / IDs', deps: 'SQLite / PostgreSQL' }]
        : []),
      { name: 'Verification Test Suite', purpose: 'Happy path, validation boundary, and error handling assertions', inputs: 'Test fixtures', outputs: 'Automated pass/fail report', deps: 'Core Domain & API' },
    ],
    plannedStructure: needsBackendApi && needsDatabase
      ? ['frontend/src/App.tsx', 'frontend/src/pages/', 'backend/main.py', 'backend/routes/', 'backend/services/', 'backend/db/schema.sql', 'tests/test_app.py']
      : ['src/app.ts', 'src/domain/service.ts', 'tests/app.test.ts'],
    endpoints: needsBackendApi
      ? [
          { path: '/api/health', method: 'GET', purpose: 'Service liveness and storage readiness check', err: '`503` if storage unavailable' },
          { path: `/api/${domain.isTaskMgr ? 'tasks' : 'items'}`, method: 'GET', purpose: 'List records with status/search filters', err: '`400` on invalid filter parameter' },
          { path: `/api/${domain.isTaskMgr ? 'tasks' : 'items'}`, method: 'POST', purpose: 'Validate input and create new record', err: '`400` on blank/invalid fields' },
          { path: `/api/${domain.isTaskMgr ? 'tasks' : 'items'}/{id}`, method: 'PATCH / DELETE', purpose: 'Update fields/status or delete record safely', err: '`404` if ID does not exist' },
        ]
      : [],
    entities: needsDatabase
      ? [
          { name: 'USERS', pk: 'user_id', fields: ['user_id (PK)', 'name', 'email (UNIQUE)', 'role', 'created_at'], rels: '1:N with RECORDS' },
          { name: domain.isTaskMgr ? 'TASKS' : 'RECORDS', pk: 'id', fields: ['id (PK)', 'user_id (FK)', 'title', 'description', 'status', 'priority', 'created_at', 'updated_at'], rels: '1:N with AUDIT_LOGS' },
          { name: 'AUDIT_LOGS', pk: 'log_id', fields: ['log_id (PK)', 'record_id (FK)', 'actor_id (FK)', 'action', 'detail', 'created_at'], rels: 'Tracks history per record' },
        ]
      : [],
    workflows: [
      'Input Submission -> Validate required fields & types -> Reject invalid payloads early.',
      needsDatabase
        ? 'Domain Mutation -> Execute parameterized DB transaction -> Record audit log -> Return updated entity.'
        : 'Domain Mutation -> Apply deterministic state update -> Refresh interface view.',
    ],
  };
}

function buildSystemDiagram(domain) {
  if (domain.isStaticFrontendOnly) {
    return [
      '```mermaid',
      'flowchart LR',
      '  User[Browser User] -->|Clicks / Input| UI[Presentation Layer: HTML / UI]',
      '  UI -->|DOM Events| Controller[Client Controller & Validators]',
      '  Controller -->|State Update| Engine[Domain Rules & State Machine]',
      domain.stack.database.includes('LocalStorage')
        ? '  Engine -->|Save / Hydrate| Store[(Browser LocalStorage)]'
        : '  Engine -->|Render Output| UI',
      '```',
    ].join('\n');
  }
  if (domain.needsBackendApi && domain.needsDatabase) {
    if (domain.isAttendance) {
      return [
        '```mermaid',
        'flowchart LR',
        '  Faculty[Faculty / Admin UI] -->|HTTPS JSON + Token| API[FastAPI Router & RBAC Guard]',
        '  API -->|Validated DTO| Service[Attendance Domain Service]',
        '  Service -->|Parameterized SQL| DB[(Relational Database: Courses / Students / Attendance)]',
        '  DB -->|Aggregated Rows| Service',
        '  Service -->|JSON Report / Status| Faculty',
        '```',
      ].join('\n');
    }
    return [
      '```mermaid',
      'flowchart LR',
      '  Client[Frontend Web UI] -->|HTTP JSON| API[REST API Router & Auth Guard]',
      '  API -->|Validated Payload| Service[Domain Service Layer]',
      '  Service -->|Parameterized SQL| DB[(PostgreSQL / SQLite DB)]',
      '  DB -->|Persisted Records| Service',
      '  Service -->|Structured JSON| Client',
      '```',
    ].join('\n');
  }
  return [
    '```mermaid',
    'flowchart LR',
    '  Caller[User / CLI Interface] -->|Input Payload| Core[Core Application Module]',
    '  Core -->|Validate| Guard[Input Guard & Business Rules]',
    '  Guard -->|Execute| Store[(Local Workspace / State)]',
    '  Store -->|Result| Caller',
    '```',
  ].join('\n');
}

function buildComponentDiagram(domain) {
  if (domain.isStaticFrontendOnly) {
    return [
      '```mermaid',
      'flowchart TB',
      '  subgraph Browser["Client Browser Sandbox"]',
      '    HTML["index.html / View Markup"]',
      '    CSS["styles.css / Responsive Grid"]',
      '    JS["app.js / State & Event Controller"]',
      '    Rules["Pure Rules & Validation Helpers"]',
      '    HTML --> JS',
      '    CSS --> HTML',
      '    JS --> Rules',
      '  end',
      '```',
    ].join('\n');
  }
  if (domain.needsBackendApi && domain.needsDatabase) {
    return [
      '```mermaid',
      'flowchart TB',
      '  subgraph Client["Presentation Tier"]',
      '    UI["Web UI / Views & Forms"]',
      '  end',
      '  subgraph Server["Application Tier"]',
      '    Auth["Auth & Role Guard"]',
      '    Router["API Route Handlers"]',
      '    Service["Domain Business Service"]',
      '    Repo["DB Repository Layer"]',
      '    Router --> Auth --> Service --> Repo',
      '  end',
      '  subgraph Data["Persistence Tier"]',
      '    DB[("Relational SQL Tables")]',
      '  end',
      '  UI -->|JSON over HTTP| Router',
      '  Repo -->|Parameterized Queries| DB',
      '```',
    ].join('\n');
  }
  return [
    '```mermaid',
    'flowchart TB',
    '  Interface["Module / CLI Entrypoint"] --> Validator["Input Validation Guard"]',
    '  Validator --> Service["Domain Business Logic"]',
    '  Service --> Persistence["Local Storage / SQLite Module"]',
    '```',
  ].join('\n');
}

function buildSequenceDiagram(domain) {
  if (domain.isTicTacToe) {
    return [
      '```mermaid',
      'sequenceDiagram',
      '  actor Player',
      '  participant UI as Board UI (index.html)',
      '  participant Engine as Game Controller (app.js)',
      '  Player->>UI: Click cell(index)',
      '  UI->>Engine: handleCellClick(index)',
      '  alt Cell empty & round active',
      '    Engine->>Engine: board[index] = currentTurn',
      '    Engine->>Engine: checkWinner(WIN_LINES)',
      '    Engine-->>UI: Highlight win/draw or switch turn',
      '  else Cell occupied or round over',
      '    Engine-->>UI: Ignore click safely (no state mutation)',
      '  end',
      '```',
    ].join('\n');
  }
  if (domain.needsBackendApi && domain.needsDatabase) {
    const actor = domain.isAttendance ? 'Faculty' : 'User';
    const action = domain.isAttendance ? 'PUT /api/sessions/{id}/attendance' : 'POST /api/items';
    return [
      '```mermaid',
      'sequenceDiagram',
      `  actor ${actor}`,
      '  participant UI as Frontend SPA',
      '  participant API as Backend API + Auth',
      '  participant DB as Relational Database',
      `  ${actor}->>UI: Submit form / action`,
      `  UI->>API: ${action}`,
      '  API->>API: Validate token & payload schema',
      '  alt Valid payload',
      '    API->>DB: Execute parameterized SQL transaction',
      '    DB-->>API: Committed rows',
      '    API-->>UI: 200 OK JSON payload',
      '    UI-->>' + actor + ': Render updated state',
      '  else Invalid input or unauthorized',
      '    API-->>UI: 400 / 403 structured JSON error',
      '    UI-->>' + actor + ': Show actionable inline error',
      '  end',
      '```',
    ].join('\n');
  }
  return [
    '```mermaid',
    'sequenceDiagram',
    '  actor User',
    '  participant UI as Client Interface',
    '  participant Core as Domain Logic',
    '  User->>UI: Trigger action',
    '  UI->>Core: Validate & process payload',
    '  Core-->>UI: Return structured state result',
    '```',
  ].join('\n');
}

function buildErDiagram(domain, profile) {
  if (!domain.needsDatabase || !profile.entities.length) return '';
  if (domain.isAttendance) {
    return [
      '```mermaid',
      'erDiagram',
      '  FACULTY ||--o{ COURSES : teaches',
      '  FACULTY ||--o{ ATTENDANCE_SESSIONS : conducts',
      '  COURSES ||--o{ ENROLLMENTS : contains',
      '  STUDENTS ||--o{ ENROLLMENTS : enrolls_in',
      '  COURSES ||--o{ ATTENDANCE_SESSIONS : schedules',
      '  ATTENDANCE_SESSIONS ||--o{ ATTENDANCE_RECORDS : captures',
      '  STUDENTS ||--o{ ATTENDANCE_RECORDS : receives',
      '```',
    ].join('\n');
  }
  return [
    '```mermaid',
    'erDiagram',
    '  USERS ||--o{ RECORDS : owns',
    '  RECORDS ||--o{ AUDIT_LOGS : generates',
    '  USERS ||--o{ AUDIT_LOGS : triggers',
    '```',
  ].join('\n');
}

function buildDeploymentDiagram(domain) {
  if (domain.isStaticFrontendOnly) {
    return [
      '```mermaid',
      'flowchart LR',
      '  Dev[Workspace Static Files] --> Server[Static HTTP / VOIDWALKER Live Preview]',
      '  Server --> Browser[User Browser]',
      '```',
    ].join('\n');
  }
  return [
    '```mermaid',
    'flowchart LR',
    '  User[Browser / Client] --> Proxy[Reverse Proxy / Gateway]',
    '  Proxy --> Web[Frontend Static Assets]',
    ...(domain.needsBackendApi ? ['  Proxy --> API[Backend Application Server]'] : []),
    ...(domain.needsDatabase ? ['  API --> DB[(Persistent SQL Database)]'] : []),
    '```',
  ].join('\n');
}

export function reviewArchitectureDocs(docs, domain, existingFiles = []) {
  const findings = [];
  const checks = [];

  const requiredBase = [
    'docs/architecture/ARCHITECTURE.md',
    'docs/architecture/REQUIREMENTS.md',
    'docs/architecture/TECH_STACK.md',
    'docs/architecture/MODULE_DESIGN.md',
    'docs/architecture/PROJECT_STRUCTURE.md',
    'docs/architecture/DATA_FLOW.md',
    'docs/architecture/SYSTEM_DIAGRAM.md',
    'docs/architecture/TESTING_PLAN.md',
    'docs/architecture/IMPLEMENTATION_PLAN.md',
  ];

  const missingBase = requiredBase.filter((p) => !docs[p] || !docs[p].trim());
  checks.push({
    name: 'Core Documentation Completeness',
    passed: missingBase.length === 0,
    detail: missingBase.length === 0 ? 'All 9 core architecture artifacts generated.' : `Missing: ${missingBase.join(', ')}`,
  });
  if (missingBase.length > 0) findings.push(`Missing base docs: ${missingBase.join(', ')}`);

  const inappropriateBackendDoc = !domain.needsBackendApi && Boolean(docs['docs/architecture/API_DESIGN.md']);
  const inappropriateDbDoc = !domain.needsDatabase && Boolean(docs['docs/architecture/DATABASE_DESIGN.md']);
  checks.push({
    name: 'Stack Suitability & No Over-Engineering',
    passed: !inappropriateBackendDoc && !inappropriateDbDoc,
    detail:
      !inappropriateBackendDoc && !inappropriateDbDoc
        ? `Omitted inapplicable layers cleanly (API=${domain.needsBackendApi}, DB=${domain.needsDatabase}).`
        : 'Detected unnecessary backend or DB design artifacts for non-server scope.',
  });
  if (inappropriateBackendDoc) delete docs['docs/architecture/API_DESIGN.md'];
  if (inappropriateDbDoc) delete docs['docs/architecture/DATABASE_DESIGN.md'];

  const diagramOk =
    String(docs['docs/architecture/ARCHITECTURE.md'] || '').includes('```mermaid') &&
    String(docs['docs/architecture/SYSTEM_DIAGRAM.md'] || '').includes('```mermaid') &&
    String(docs['docs/architecture/DATA_FLOW.md'] || '').includes('```mermaid');
  checks.push({
    name: 'Diagram & Data Flow Consistency',
    passed: diagramOk,
    detail: diagramOk ? 'System topology, component, and sequence Mermaid diagrams verified.' : 'Mermaid diagrams missing in architecture docs.',
  });

  const reqContent = String(docs['docs/architecture/REQUIREMENTS.md'] || '');
  const securityOk = /security|confinement|parameterized|validation|sanitiz/i.test(reqContent);
  checks.push({
    name: 'Security & Validation Coverage',
    passed: securityOk,
    detail: securityOk ? 'Input validation and security safeguards specified.' : 'Security requirements sparse.',
  });

  const testOk = String(docs['docs/architecture/TESTING_PLAN.md'] || '').length > 120;
  checks.push({
    name: 'Testing & Deployment Feasibility',
    passed: testOk,
    detail: testOk
      ? `Testing strategy aligned with ${domain.stack.testing}${existingFiles.length ? ` (inspected ${existingFiles.length} workspace file(s))` : ''}.`
      : 'Testing plan incomplete.',
  });

  const passedCount = checks.filter((c) => c.passed).length;
  return {
    passed: checks.every((c) => c.passed),
    score: Math.round((passedCount / checks.length) * 100),
    checks,
    findings,
  };
}

export function generateArchitectureDocs({
  projectId,
  goal,
  projectLabel = '',
  projectDescription = '',
  existingFiles = [],
  priorTasks = [],
  selectedAgents = [],
  modificationFeedback = '',
  isUpdate = false,
  existingDocs = {},
}) {
  const domain = analyzeProjectDomain(
    goal,
    projectLabel,
    projectDescription,
    existingFiles,
    priorTasks,
    modificationFeedback
  );
  const profile = buildDomainProfile(domain);
  const { title, stack, needsBackendApi, needsDatabase, isStaticFrontendOnly, architectureStyle } = domain;

  const docNames = [
    'docs/architecture/ARCHITECTURE.md',
    'docs/architecture/REQUIREMENTS.md',
    'docs/architecture/TECH_STACK.md',
    'docs/architecture/MODULE_DESIGN.md',
    'docs/architecture/PROJECT_STRUCTURE.md',
    'docs/architecture/DATA_FLOW.md',
    'docs/architecture/SYSTEM_DIAGRAM.md',
    'docs/architecture/TESTING_PLAN.md',
    'docs/architecture/IMPLEMENTATION_PLAN.md',
  ];
  if (needsBackendApi) docNames.push('docs/architecture/API_DESIGN.md');
  if (needsDatabase) docNames.push('docs/architecture/DATABASE_DESIGN.md');

  const revisionSection = [];
  if (isUpdate || modificationFeedback || Object.keys(existingDocs || {}).length > 0) {
    revisionSection.push(
      '',
      '## Revision & Requirement Alignment Notes',
      '',
      `- **Revision Trigger**: ${modificationFeedback ? `Human feedback — "${modificationFeedback}"` : goal}`,
      '- **Update Policy**: Existing `docs/architecture/*.md` artifacts updated cleanly in place without creating duplicate files; existing source files preserved.',
      ''
    );
  }

  const docs = {};

  docs['docs/architecture/ARCHITECTURE.md'] = [
    `# System Architecture — ${title}`,
    '',
    `- **Project ID**: \`${projectId}\``,
    `- **Objective**: ${goal}`,
    `- **Architecture Style**: ${architectureStyle}`,
    `- **Domain Profile**: \`${domain.domainKind}\``,
    '',
    '## Overview & System Context',
    '',
    domain.description || profile.problemStatement,
    '',
    '## Problem Statement',
    '',
    profile.problemStatement,
    '',
    '## System Architecture Diagram',
    '',
    buildSystemDiagram(domain),
    '',
    '## Key Architectural Decisions',
    '',
    `1. **Presentation / UI**: ${stack.frontend}`,
    `2. **Application Logic / Backend**: ${stack.backend}`,
    `3. **Persistence**: ${stack.database}`,
    `4. **Deployment / Runtime**: ${stack.deployment}`,
    '5. **Workspace Isolation**: All source modules, assets, and specification documents are confined strictly inside the selected project workspace.',
    '',
    '## Workflows Summary',
    '',
    ...profile.workflows.map((w, i) => `${i + 1}. ${w}`),
    '',
    '## Documentation Artifacts',
    '',
    ...docNames.map((n) => `- \`${n}\``),
    ...revisionSection,
  ].join('\n');

  docs['docs/architecture/REQUIREMENTS.md'] = [
    `# Requirements Specification — ${title}`,
    '',
    `Derived from project context, workspace inspection (${existingFiles.length} existing file(s)), and task objective: _${goal}_`,
    ...(modificationFeedback ? ['', `> **Applied Modification Feedback**: ${modificationFeedback}`] : []),
    '',
    '## User Roles & Permissions',
    '',
    '| Role | Responsibilities & Access |',
    '|---|---|',
    ...profile.roles.map((r) => `| **${r.role}** | ${r.access} |`),
    '',
    '## Main Features',
    '',
    ...profile.features.map((f) => `- ${f}`),
    '',
    '## Functional Requirements',
    '',
    ...profile.functionalRequirements.map((r) => `- ${r}`),
    ...(modificationFeedback ? [`- **FR-Update**: Incorporate requested requirement refinement — ${modificationFeedback}.`] : []),
    '',
    '## Non-Functional Requirements',
    '',
    ...profile.nonFunctionalRequirements.map((r) => `- ${r}`),
    '',
    '## Business Rules',
    '',
    ...profile.businessRules.map((b) => `- ${b}`),
    '',
    '## Technical Constraints',
    '',
    ...profile.constraints.map((c) => `- ${c}`),
    '',
    '## External Integrations',
    '',
    ...profile.integrations.map((item) => `- ${item}`),
    '',
  ].join('\n');

  docs['docs/architecture/TECH_STACK.md'] = [
    `# Technology Stack — ${title}`,
    '',
    '| Layer | Selected Technology | Architectural Rationale |',
    '|---|---|---|',
    `| Presentation / UI | ${stack.frontend} | Matches UI complexity and user interaction pattern |`,
    `| Application / Backend | ${stack.backend} | Clear separation of concerns and predictable error handling |`,
    `| Data Persistence | ${stack.database} | ${needsDatabase ? 'Normalized schema with referential integrity and indexed lookups' : 'Avoids unnecessary database infrastructure'} |`,
    `| Testing & QA | ${stack.testing} | Repeatable verification of core rules and boundary errors |`,
    `| Deployment | ${stack.deployment} | Friction-free execution for target runtime |`,
    '',
    '## Explicitly Omitted Components',
    '',
    `- **Backend API Server**: ${needsBackendApi ? 'Required and included (`docs/architecture/API_DESIGN.md`)' : 'Omitted — unnecessary for client-side / standalone scope'}`,
    `- **External Database Engine**: ${needsDatabase ? 'Required and included (`docs/architecture/DATABASE_DESIGN.md`)' : 'Omitted — state managed cleanly in browser/local runtime'}`,
    '',
  ].join('\n');

  docs['docs/architecture/MODULE_DESIGN.md'] = [
    `# Module Design — ${title}`,
    '',
    '## Module Inventory',
    '',
    '| Module | Responsibility | Inputs | Outputs | Dependencies |',
    '|---|---|---|---|---|',
    ...profile.modules.map((m) => `| \`${m.name}\` | ${m.purpose} | ${m.inputs} | ${m.outputs} | ${m.deps} |`),
    '| `docs/architecture/*.md` | System architecture, specs, diagrams, plans | Project context | Markdown docs | None |',
    '| `README.md` | Synchronized project guide & honest status audit | Workspace files | Project README | None |',
    '',
    '## Module Interactions',
    '',
    ...profile.workflows.map((w, idx) => `${idx + 1}. ${w}`),
    '',
  ].join('\n');

  const structurePaths = Array.from(
    new Set([
      ...existingFiles.filter((f) => !f.startsWith('docs/') && f !== 'README.md'),
      ...profile.plannedStructure,
    ])
  );

  docs['docs/architecture/PROJECT_STRUCTURE.md'] = [
    `# Project Structure — ${title}`,
    '',
    '## Recommended Directory Tree',
    '',
    '```text',
    `${projectId}/`,
    '├── docs/architecture/',
    ...docNames.map((n) => `│   ├── ${n.split('/').slice(2).join('/')}`),
    ...structurePaths.map((p) => `├── ${p}`),
    '└── README.md',
    '```',
    '',
    '## Key Paths & Purpose',
    '',
    '| Path | Purpose |',
    '|---|---|',
    '| `docs/architecture/` | Architecture blueprint, requirements, stack decisions, diagrams, testing & implementation plans |',
    ...structurePaths.map((p) => `| \`${p}\` | Domain implementation / verification target for ${title} |`),
    '| `README.md` | Complete developer overview, diagrams, setup, and live implementation status |',
    '',
  ].join('\n');

  docs['docs/architecture/DATA_FLOW.md'] = [
    `# Data Flow & Sequences — ${title}`,
    '',
    '## Primary Execution Workflows',
    '',
    ...profile.workflows.map((w, i) => `${i + 1}. ${w}`),
    '',
    '## Request / Action Sequence Diagram',
    '',
    buildSequenceDiagram(domain),
    '',
    '## Data Flow Topology',
    '',
    buildSystemDiagram(domain),
    '',
  ].join('\n');

  docs['docs/architecture/SYSTEM_DIAGRAM.md'] = [
    `# System & Component Diagrams — ${title}`,
    '',
    '## 1. High-Level System Architecture',
    '',
    buildSystemDiagram(domain),
    '',
    '## 2. Internal Component Diagram',
    '',
    buildComponentDiagram(domain),
    '',
    '## 3. Sequence Diagram',
    '',
    buildSequenceDiagram(domain),
    '',
    ...(needsDatabase
      ? ['## 4. Database Entity-Relationship (ER) Diagram', '', buildErDiagram(domain, profile), '']
      : []),
    `## ${needsDatabase ? '5' : '4'}. Deployment & Execution Topology`,
    '',
    buildDeploymentDiagram(domain),
    '',
  ].join('\n');

  docs['docs/architecture/TESTING_PLAN.md'] = [
    `# Testing Strategy & Verification Plan — ${title}`,
    '',
    '## Test Matrix',
    '',
    '| Test Category | Target Scope | Pass Criteria |',
    '|---|---|---|',
    '| Unit Tests | Domain business rules & state transitions | 100% deterministic outputs across edge cases |',
    '| Validation Guards | Blank, whitespace, null, and invalid enum inputs | Rejected safely with explicit error feedback |',
    needsBackendApi
      ? '| API Contract Tests | Auth, HTTP status codes, JSON payload schemas | Exact 200/400/401/403/404 compliance |'
      : '| DOM / UI Interaction Tests | Event handlers, reset actions, responsive state | Zero uncaught console errors or broken clicks |',
    needsDatabase
      ? '| Persistence & Integrity | Foreign keys, unique constraints, parameterized SQL | Zero duplicate violations or SQL injection vectors |'
      : '| Asset & Preview Verification | Static asset linking (`index.html`, CSS, JS) | Clean load in VOIDWALKER Live Preview |',
    '| Security Audit | Path confinement, XSS sanitization, secret hygiene | Zero high/medium findings |',
    '',
  ].join('\n');

  const pipelineText = (
    selectedAgents && selectedAgents.length > 0
      ? selectedAgents
      : ['planner', 'researcher', 'architect', 'reviewer', 'memory']
  ).join(' -> ');

  docs['docs/architecture/IMPLEMENTATION_PLAN.md'] = [
    `# Implementation Plan — ${title}`,
    '',
    `- **Orchestration Pipeline**: \`${pipelineText}\``,
    '',
    '## Phased Implementation Roadmap',
    '',
    '1. **Phase 1 — Architecture & Human Approval Gate**: Finalize requirements, tech choices, Mermaid diagrams, and directory plan; pause for operator approval/modifications if required.',
    `2. **Phase 2 — Core Modules**: Implement ${profile.plannedStructure.slice(0, 3).map((p) => `\`${p}\``).join(', ')} adhering strictly to \`docs/architecture/MODULE_DESIGN.md\`.`,
    needsBackendApi || needsDatabase
      ? '3. **Phase 3 — Persistence, Auth & API Contracts**: Provision relational schema constraints, RBAC guards, and typed endpoints.'
      : '3. **Phase 3 — Interactive UI & Polish**: Wire responsive controls, visual state indicators, and edge-case interaction guards.',
    '4. **Phase 4 — Automated Verification & Security Review**: Execute `docs/architecture/TESTING_PLAN.md`, resolve any defects via Debugger/Developer loop, and synchronize `README.md`.',
    '',
    '## Key Risks & Mitigations',
    '',
    '- **Scope Drift**: Mitigated by tying implementation strictly to approved `docs/architecture/REQUIREMENTS.md` and `docs/architecture/PROJECT_STRUCTURE.md`.',
    isStaticFrontendOnly
      ? '- **Broken Static Asset Links**: Mitigated by Live Preview link validation before completion.'
      : '- **Data Integrity / Validation Gaps**: Mitigated by parameterized SQL constraints and strict boundary input guards.',
    '',
    '## Human Approval Checkpoints',
    '',
    '- Checkpoint after Architecture Generation: Review architecture summary, stack, Mermaid diagrams, and folder structure before full code implementation.',
    '',
  ].join('\n');

  if (needsBackendApi) {
    docs['docs/architecture/API_DESIGN.md'] = [
      `# API Design — ${title}`,
      '',
      '## Design Conventions',
      '',
      '- JSON request and response bodies (`Content-Type: application/json`)',
      '- Uniform error payload `{ "error": { "code", "message", "detail" } }`',
      '- Input validation executed at API boundary before calling domain services',
      '',
      '## Endpoint Contracts',
      '',
      '| Endpoint | Method | Purpose | Error Handling |',
      '|---|---|---|---|',
      ...profile.endpoints.map((ep) => `| \`${ep.path}\` | \`${ep.method}\` | ${ep.purpose} | ${ep.err} |`),
      '',
    ].join('\n');
  }

  if (needsDatabase) {
    docs['docs/architecture/DATABASE_DESIGN.md'] = [
      `# Database Design — ${title}`,
      '',
      '## Entity-Relationship Diagram',
      '',
      buildErDiagram(domain, profile),
      '',
      '## Core Schema Principles',
      '',
      '- Parameterized SQL queries exclusively — zero string interpolation.',
      '- Explicit primary keys, foreign-key cascades/restrictions, and unique composite indexes.',
      '- Audit timestamps (`created_at`, `updated_at`) tracked on domain records.',
      '',
      '## Logical Entities & Columns',
      '',
      ...profile.entities.flatMap((ent, i) => [
        `### ${i + 1}. \`${ent.name}\``,
        `- **Primary Key**: \`${ent.pk}\``,
        `- **Columns**: ${ent.fields.map((f) => `\`${f}\``).join(', ')}`,
        `- **Relationships / Constraints**: ${ent.rels}`,
        '',
      ]),
    ].join('\n');
  }

  const qualityReview = reviewArchitectureDocs(docs, domain, existingFiles);
  if (!qualityReview.passed && qualityReview.findings.length > 0) {
    docs['docs/architecture/ARCHITECTURE.md'] += `\n## Reviewer Quality Check\n\n- Findings addressed: ${qualityReview.findings.join('; ')}\n`;
  }

  return docs;
}

export function buildArchitecturePreview({
  projectId,
  goal,
  projectLabel = '',
  projectDescription = '',
  existingFiles = [],
  priorTasks = [],
  modificationFeedback = '',
  docPaths = [],
}) {
  const domain = analyzeProjectDomain(
    goal,
    projectLabel,
    projectDescription,
    existingFiles,
    priorTasks,
    modificationFeedback
  );
  const profile = buildDomainProfile(domain);
  const actualFiles = Array.from(new Set(Array.isArray(existingFiles) ? existingFiles : [])).sort();
  const structure = Array.from(
    new Set([...docPaths, ...profile.plannedStructure, ...actualFiles, 'README.md'])
  );

  return {
    project_id: projectId,
    title: domain.title,
    architecture_style: domain.architectureStyle,
    summary: profile.problemStatement,
    tech_stack: domain.stack,
    needs_backend_api: domain.needsBackendApi,
    needs_database: domain.needsDatabase,
    system_diagram: buildSystemDiagram(domain),
    component_diagram: buildComponentDiagram(domain),
    sequence_diagram: buildSequenceDiagram(domain),
    er_diagram: domain.needsDatabase ? buildErDiagram(domain, profile) : '',
    deployment_diagram: buildDeploymentDiagram(domain),
    modules: profile.modules,
    endpoints: domain.needsBackendApi ? profile.endpoints : [],
    entities: domain.needsDatabase ? profile.entities : [],
    folder_structure: structure,
    actual_files: actualFiles,
    doc_files: docPaths,
    modification_feedback: modificationFeedback || null,
  };
}

export function buildProjectReadme({
  projectId,
  goal,
  projectLabel = '',
  projectDescription = '',
  workspaceFiles = [],
  tested = false,
  testSummary = '',
  selectedAgents = [],
  priorTasks = [],
  modificationFeedback = '',
}) {
  const files = Array.from(new Set([...(workspaceFiles || []), 'README.md'])).sort();
  const domain = analyzeProjectDomain(
    goal,
    projectLabel,
    projectDescription,
    files,
    priorTasks,
    modificationFeedback
  );
  const profile = buildDomainProfile(domain);
  const { title, stack, needsBackendApi, needsDatabase, isStaticFrontendOnly } = domain;

  const codeFiles = files.filter((f) => !f.startsWith('docs/') && f !== 'README.md' && !f.startsWith('test') && !f.startsWith('tests/'));
  const testFiles = files.filter((f) => f.startsWith('test') || f.startsWith('tests/') || f.includes('.test.'));
  const docFiles = files.filter((f) => f.startsWith('docs/'));
  const hasIndexHtml = files.includes('index.html') || files.includes('frontend/index.html');
  const hasBackendServer = files.includes('backend/server.mjs') || files.includes('server.mjs') || files.includes('package.json');

  const implementedItems = [];
  if (docFiles.length > 0) implementedItems.push(`Architecture & planning documentation in \`docs/architecture/\` (${docFiles.length} file(s))`);
  if (codeFiles.length > 0) implementedItems.push(`Workspace modules: ${codeFiles.map((c) => `\`${c}\``).join(', ')}`);
  if (implementedItems.length === 0) implementedItems.push('Workspace initialized with `README.md`');

  const testedItems = tested
    ? [testSummary || 'Workspace deliverables verified during task execution']
    : ['Automated tests have not been executed yet for this workspace revision.'];

  const plannedItems = [];
  if (codeFiles.length === 0) plannedItems.push('Implement core application modules defined in `docs/architecture/MODULE_DESIGN.md` and `docs/architecture/PROJECT_STRUCTURE.md`.');
  if (testFiles.length === 0 && !tested) plannedItems.push('Implement and execute automated verification tests per `docs/architecture/TESTING_PLAN.md`.');
  if (plannedItems.length === 0) plannedItems.push('No pending core milestones; iterate cleanly as new requirements arrive.');

  const lines = [
    `# ${title}`,
    '',
    '## Overview',
    '',
    projectDescription || `Workspace \`${projectId}\` managed by VOIDWALKER for: ${goal}.`,
    '',
    '## Objectives',
    '',
    `- Deliver a clean, maintainable architecture & implementation for **${title}** addressing: **${goal}**.`,
    '- Maintain strict workspace isolation, accurate documentation, and verifiable quality gates.',
    '',
    '## Problem Statement',
    '',
    profile.problemStatement,
    '',
    '## Functional Requirements',
    '',
    ...profile.functionalRequirements.map((r) => `- ${r}`),
    '',
    '## Non-Functional Requirements',
    '',
    ...profile.nonFunctionalRequirements.map((r) => `- ${r}`),
    '',
    '## Tech Stack',
    '',
    `- **Frontend / UI**: ${stack.frontend}`,
    `- **Backend / Logic**: ${stack.backend}`,
    `- **Database / Persistence**: ${stack.database}`,
    `- **Testing**: ${stack.testing}`,
    `- **Deployment**: ${stack.deployment}`,
    '',
    '## System Architecture',
    '',
    `Architecture Style: **${domain.architectureStyle}**`,
    '',
    '## Architecture Diagrams',
    '',
    buildSystemDiagram(domain),
    '',
    buildSequenceDiagram(domain),
    '',
    ...(needsDatabase ? [buildErDiagram(domain, profile), ''] : []),
    '## Folder Structure',
    '',
    '```text',
    `${projectId}/`,
    ...files.map((f) => `├── ${f}`),
    '```',
    '',
    '## Module Descriptions',
    '',
    ...profile.modules.map((m) => `- **\`${m.name}\`**: ${m.purpose} (Deps: ${m.deps})`),
    ...files.map((f) => `- \`${f}\` — Active workspace file`),
    '',
    '## Data Flow',
    '',
    ...profile.workflows.map((w, i) => `${i + 1}. ${w}`),
    '',
  ];

  if (needsBackendApi && (files.includes('docs/architecture/API_DESIGN.md') || files.includes('docs/API_DESIGN.md'))) {
    lines.push(
      '## API Design',
      '',
      ...profile.endpoints.map((ep) => `- \`${ep.method} ${ep.path}\` — ${ep.purpose}`),
      '',
      'Full schema & error details in `docs/architecture/API_DESIGN.md`.',
      ''
    );
  }
  if (needsDatabase && (files.includes('docs/architecture/DATABASE_DESIGN.md') || files.includes('docs/DATABASE_DESIGN.md'))) {
    lines.push(
      '## Database Design',
      '',
      ...profile.entities.map((ent) => `- **${ent.name}** (\`${ent.pk}\`): ${ent.rels}`),
      '',
      'Full schema & constraints in `docs/architecture/DATABASE_DESIGN.md`.',
      ''
    );
  }

  lines.push(
    '## Execution Workflow',
    '',
    `- Active orchestration pipeline: \`${(selectedAgents && selectedAgents.length > 0 ? selectedAgents : ['planner', 'researcher', 'architect', 'reviewer', 'memory']).join(' -> ')}\``,
    '',
    '### Implemented',
    ...implementedItems.map((i) => `- ${i}`),
    '',
    '### Tested',
    ...testedItems.map((i) => `- ${i}`),
    '',
    '### Planned',
    ...plannedItems.map((i) => `- ${i}`),
    '',
    '## Testing Strategy',
    '',
    `- Stack Verification: ${stack.testing}`,
    `- Test Files in Workspace: ${testFiles.length > 0 ? testFiles.map((t) => `\`${t}\``).join(', ') : 'None implemented yet (see `docs/architecture/TESTING_PLAN.md`)'}`,
    `- Current Test Status: ${tested ? 'Verified' : 'Not yet tested'}`,
    '',
    '## Installation',
    '',
    ...(hasBackendServer
      ? ['Uses Node.js 22 built-in runtime (`node:http`, `node:sqlite`, `node:test`) with zero external dependencies required.']
      : hasIndexHtml || isStaticFrontendOnly
        ? ['No package build required for static HTML/CSS/JS; ensure workspace files sit in the same root directory.']
        : files.some((f) => f.endsWith('.py'))
          ? ['```bash', 'python3 -m venv .venv && source .venv/bin/activate', 'pip install -r requirements.txt  # if dependencies present', '```']
          : ['Follow dependencies declared in project root (`package.json` or `pyproject.toml`) or review `docs/architecture/TECH_STACK.md`.']),
    '',
    '## Running Instructions',
    ''
  );

  if (hasBackendServer) {
    lines.push(
      '### Embedded VOIDWALKER Live Preview',
      '1. Open **Projects** and select this workspace.',
      '2. Click **Run Project** to launch the full-stack server and interactive Live Preview.',
      '',
      '### Local Execution & Tests',
      '```bash',
      'npm start',
      'npm test',
      '```',
      ''
    );
  } else if (hasIndexHtml) {
    lines.push(
      '### Embedded VOIDWALKER Live Preview',
      '1. Open **Projects** and select this workspace.',
      '2. Click **Run Project** to launch `index.html` inside the isolated Live Preview frame.',
      '',
      '### Local HTTP Server',
      '```bash',
      'python3 -m http.server 8080',
      '# Visit http://localhost:8080',
      '```',
      ''
    );
  } else if (files.some((f) => f.endsWith('.py'))) {
    const pyTests = testFiles.filter((f) => f.endsWith('.py'));
    lines.push('```bash', `python3 -m unittest ${pyTests.join(' ')}`.trim(), '```', '');
  } else {
    lines.push('Review `docs/architecture/ARCHITECTURE.md` and `docs/architecture/IMPLEMENTATION_PLAN.md`, then submit an implementation task when ready.', '');
  }

  lines.push(
    '## Deployment Notes',
    '',
    `- Recommended Target: ${stack.deployment}`,
    '',
    '## Limitations',
    '',
    '- Implementation scope strictly reflects files currently present and verified in this workspace.',
    '',
    '## Future Enhancements',
    '',
    '- Expand automated edge-case test coverage and incremental feature modules following `docs/architecture/IMPLEMENTATION_PLAN.md`.',
    '',
    '## Conclusion',
    '',
    `\`${title}\` maintains synchronized architecture specifications, diagrams, and workspace files inside \`${projectId}\`.`,
    ''
  );

  return lines.join('\n');
}
