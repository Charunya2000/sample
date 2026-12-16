import { fileURLToPath, pathToFileURL } from 'node:url';
import { basename, dirname, isAbsolute, resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';

const INDEX_NAME = 'cmat-styleguide';
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_RULES_PATH = resolve(SCRIPT_DIR, './styleguide_rules.json');
const BATCH_SIZE = 16;
const SETTING_NAMES = {
  searchEndpoint: 'searchEndpoint.new.t3',
  searchKey: 'aiupload.new.t3.api.key',
  embeddingsEndpoint: 'embeddingsEndpoint',
  embeddingsKey: 'openai.api.key'
};

function logProgress(detail) {
  console.log(JSON.stringify({ kpmsg: { id: 'AI_PORTAL_NOTEBOOK', name: 'styleguideUpload', detail } }));
}

/**
 * Resolves a package across CWD, the script's directory, and known orchestrator/app folders
 * so running from a different directory (e.g., UI folder) still finds installed packages.
 */
async function importPackage(specifier) {
  try {
    return await import(specifier);
  } catch (err) {
    const candidateBases = [
      process.cwd(),
      SCRIPT_DIR,
      resolve(SCRIPT_DIR, '..'),
      resolve(SCRIPT_DIR, '../..'),
      resolve(SCRIPT_DIR, '../../..'),
      resolve(SCRIPT_DIR, '../../../..')
    ];

    for (const base of candidateBases) {
      const candidateEntry = resolve(base, 'package.json');
      if (existsSync(candidateEntry)) {
        try {
          const req = createRequire(candidateEntry);
          const resolvedPath = req.resolve(specifier);
          return await import(pathToFileURL(resolvedPath).href);
        } catch {
          // Try next candidate base
        }
      }
    }

    throw new Error(
      `Cannot resolve package "${specifier}" from "${process.cwd()}" or "${SCRIPT_DIR}". ` +
      `Ensure "${specifier}" is installed in the project's node_modules. Original error: ${err.message}`
    );
  }
}

function getSettings(envName) {
  const prefix = `host.${envName}-aiportal-web-2.aisvc.aksnp.azure.kp.org.`;
  return Object.fromEntries(Object.entries(SETTING_NAMES).map(([name, suffix]) => [
    name, process.env[`${prefix}${suffix}`]?.trim()
  ]));
}

async function loadSettings(requireEmbeddings) {
  const profileEnv = process.env.KPCONFIG_PROFILE?.split('-').at(-1);
  const envName = process.env.envName || process.env.ENV_NAME || profileEnv || 'dev';
  const required = requireEmbeddings ? Object.keys(SETTING_NAMES) : ['searchEndpoint', 'searchKey'];
  let settings = getSettings(envName);
  if (required.some(key => !settings[key]) && profileEnv === envName) {
    const configModulePath = resolve(SCRIPT_DIR, '../../../../scripts/configActions.js');
    const { setProcessEnvironment } = await import(pathToFileURL(configModulePath).href);
    await setProcessEnvironment();
    settings = getSettings(envName);
  }
  const missing = required.filter(key => !settings[key]);
  if (missing.length) throw new Error(`Missing ${envName} configuration for ${missing.join(', ')}.`);
  return { envName, ...settings };
}

async function openIndex(requireEmbeddings) {
  const settings = await loadSettings(requireEmbeddings);
  const { AzureKeyCredential, SearchClient, SearchIndexClient } = await importPackage('@azure/search-documents');
  const credential = new AzureKeyCredential(settings.searchKey);
  const index = await new SearchIndexClient(settings.searchEndpoint, credential).getIndex(INDEX_NAME);
  const searchClient = new SearchClient(settings.searchEndpoint, INDEX_NAME, credential);
  return { settings, index, searchClient };
}

function normalizedFieldName(name) {
  return name.toLowerCase().replace(/_/g, '');
}

function findNamedField(fields, names) {
  for (const name of names) {
    const field = fields.find(candidate => normalizedFieldName(candidate.name) === normalizedFieldName(name));
    if (field) return field;
  }
}

function selectField(fields, names, override, flag) {
  const match = override
    ? fields.find(field => field.name === override)
    : findNamedField(fields, names) ?? (fields.length === 1 ? fields[0] : undefined);
  if (!match) {
    const available = fields.map(field => field.name).join(', ') || 'none';
    throw new Error(`Could not select ${flag} for ${INDEX_NAME}. Eligible fields: ${available}. Run --inspect-index to view the schema.`);
  }
  return match;
}

function getDocumentKey(index) {
  const key = index.fields.find(field => field.key && field.type === 'Edm.String');
  if (!key) throw new Error(`${INDEX_NAME} has no string document key.`);
  return key.name;
}

function getIndexMapping(index, contentField, vectorField) {
  const key = getDocumentKey(index);
  const strings = index.fields.filter(field => !field.key && field.type === 'Edm.String');
  const configs = index.semanticSearch?.configurations ?? [];
  const semantic = configs.find(config => config.name === index.semanticSearch?.defaultConfigurationName)
    ?? (configs.length === 1 ? configs[0] : undefined);
  const priorText = semantic?.prioritizedFields?.contentFields?.map(field => field.name) ?? [];
  const title = findNamedField(strings, [semantic?.prioritizedFields?.titleField?.name ?? 'title', 'title', 'document_title']);
  const searchableText = strings.filter(field => field.name !== title?.name && !field.hidden && field.searchable !== false);
  const content = selectField(searchableText, [...priorText, 'content', 'chunk', 'text', 'chunk_text', 'page_content', 'body', 'description'], contentField, '--content-field');
  const vectorFields = index.fields.filter(field => field.type === 'Collection(Edm.Single)'
    && Number.isInteger(field.vectorSearchDimensions) && field.vectorSearchDimensions > 0);
  const vector = selectField(vectorFields, [`${content.name}_vector`, 'content_vector', 'text_vector', 'chunk_vector', 'embedding', 'vector'], vectorField, '--vector-field');
  const chunk = findNamedField(index.fields.filter(field => ['Edm.Int32', 'Edm.Int64'].includes(field.type)), ['chunk_number', 'page_number']);

  return { key, content: content.name, vector: vector.name, dimensions: vector.vectorSearchDimensions, title: title?.name, chunk: chunk?.name };
}

async function inspectIndex() {
  const { settings, index } = await openIndex(false);
  return {
    indexName: INDEX_NAME,
    envName: settings.envName,
    fields: index.fields.map(({ name, type, key, searchable, hidden, vectorSearchDimensions }) => ({
      name, type, key, searchable, hidden, vectorSearchDimensions
    }))
  };
}

function resolveRulesPath(explicitPath) {
  const candidate = explicitPath?.trim() || process.env.STYLE_GUIDE_JSON_PATH?.trim();
  if (!candidate) return DEFAULT_RULES_PATH;
  //return resolve(candidate);
  return isAbsolute(candidate) ? resolve(candidate) : resolve(SCRIPT_DIR, candidate);
}

/**
 * Builds the text to embed strictly from `summary` and `example` (`correct` / `incorrect`).
 */
export function buildEmbeddingText(rule) {
  const parts = [];
  const summary = typeof rule?.summary === 'string' ? rule.summary.trim() : '';
  if (summary) {
    parts.push(`Summary: ${summary}`);
  }

  const example = rule?.example;
  if (example && typeof example === 'object') {
    if (typeof example.correct === 'string' && example.correct.trim()) {
      parts.push(`Example (correct): ${example.correct.trim()}`);
    }
    if (typeof example.incorrect === 'string' && example.incorrect.trim()) {
      parts.push(`Example (incorrect): ${example.incorrect.trim()}`);
    }
  } else if (typeof example === 'string' && example.trim()) {
    parts.push(`Example: ${example.trim()}`);
  }

  return parts.join('\n');
}

export async function loadStyleGuideRules(rulesPath) {
  const resolvedPath = resolveRulesPath(rulesPath);
  const raw = await readFile(resolvedPath, 'utf8');
  const parsed = JSON.parse(raw);
  const rules = Array.isArray(parsed) ? parsed : parsed?.rules;
  if (!Array.isArray(rules)) {
    throw new Error(`Invalid rules JSON format in ${basename(resolvedPath)}: expected a "rules" array.`);
  }

  const invalidRuleIds = [];
  const missingEmbedTextIds = [];

  const documents = rules.map((rule, index) => {
    const id = typeof rule?.rule_id === 'string' && rule.rule_id.trim() ? rule.rule_id.trim() : '';
    if (!id) {
      invalidRuleIds.push(`index ${index}`);
    }
    const embeddingText = buildEmbeddingText(rule);
    if (!embeddingText) {
      missingEmbedTextIds.push(id || `index ${index}`);
    }
    return {
      id,
      embeddingText,
      title: id,
      chunkNumber: Number.isInteger(rule?.page_number) ? rule.page_number : index + 1
    };
  });

  return {
    resolvedPath,
    documents,
    ruleCount: rules.length,
    invalidRuleIds,
    missingEmbedTextIds
  };
}

function buildUploadDocument(doc, vector, mapping) {
  const payload = {
    [mapping.key]: doc.id,
    [mapping.content]: doc.embeddingText,
    [mapping.vector]: vector
  };
  if (mapping.title) payload[mapping.title] = doc.title;
  if (mapping.chunk) payload[mapping.chunk] = doc.chunkNumber;
  return payload;
}

export async function vectorizeAndUploadStyleGuide({ rulesPath, dryRun = false, contentField, vectorField } = {}) {
  const { resolvedPath, documents, ruleCount, invalidRuleIds, missingEmbedTextIds } = await loadStyleGuideRules(rulesPath);
  const result = {
    indexName: INDEX_NAME,
    rulesFile: basename(resolvedPath),
    rulesPath: resolvedPath,
    ruleCount,
    invalidRuleIds,
    missingEmbedTextIds,
    chunks: documents.length,
    uploaded: 0
  };
  logProgress({ stage: 'parsed', dryRun, ...result });

  if (!documents.length || invalidRuleIds.length || missingEmbedTextIds.length) {
    throw new Error(
      `Rules validation failed in ${basename(resolvedPath)} (invalid ids: ${invalidRuleIds.join(', ') || 'none'}; missing summary/example text: ${missingEmbedTextIds.join(', ') || 'none'}).`
    );
  }
  if (dryRun) return result;

  const { settings, index, searchClient } = await openIndex(true);
  const mapping = getIndexMapping(index, contentField, vectorField);
  logProgress({ stage: 'index-mapping', indexName: INDEX_NAME, envName: settings.envName, ...mapping });
  const { AzureOpenAI } = await importPackage('openai');
  // Use the portal's Azure embedding deployment, as in uploadknowledgebase.js.
  // The Next.js vectorizePrompt node depends on application-only imports.
  const embedClient = new AzureOpenAI({
    endpoint: settings.embeddingsEndpoint,
    apiKey: settings.embeddingsKey,
    deployment: 'gpt-4o-aisvc',
    apiVersion: '2023-05-15',
    maxRetries: 3,
    timeout: 30000
  });

  for (let offset = 0; offset < documents.length; offset += BATCH_SIZE) {
    const batch = documents.slice(offset, offset + BATCH_SIZE);
    const response = await embedClient.embeddings.create({
      model: 'text-embedding-ada-002',
      input: batch.map(doc => doc.embeddingText),
      encoding_format: 'float'
    });
    const vectors = new Map(response.data.map(item => [item.index, item.embedding]));
    const uploadDocs = batch.map((doc, index) => {
      const vector = vectors.get(index);
      if (!Array.isArray(vector) || vector.length !== mapping.dimensions || !vector.every(Number.isFinite)) {
        const returned = Array.isArray(vector) ? `${vector.length} values` : 'no vector';
        throw new Error(`Invalid embedding for ${doc.id}. Field ${mapping.vector} expects ${mapping.dimensions} values; received ${returned}. ${result.uploaded} prior writes confirmed.`);
      }
      return buildUploadDocument(doc, vector, mapping);
    });

    const upload = await searchClient.mergeOrUploadDocuments(uploadDocs, { throwOnAnyFailure: false });
    const byId = new Map(upload.results.map(item => [item.key, item]));
    const failed = [];
    for (const doc of batch) {
      const item = byId.get(doc.id);
      if (item?.succeeded) result.uploaded++;
      else failed.push(`${doc.id} (${item?.statusCode ?? 'no confirmation'})`);
    }
    logProgress({ stage: 'batch-upload', envName: settings.envName, indexName: INDEX_NAME, uploaded: result.uploaded, chunks: result.chunks, failed });
    if (failed.length) throw new Error(`Azure AI Search did not confirm: ${failed.join(', ')}.`);
  }

  return result;
}

async function matchUploadedChunk(searchClient, doc, contentField) {
  try {
    const stored = await searchClient.getDocument(doc.id, { selectedFields: [contentField] });
    return stored[contentField] === doc.embeddingText ? 'matches' : 'changed';
  } catch (error) {
    if (error.statusCode === 404) return 'missing';
    throw error;
  }
}

async function deleteStyleGuideUpload({ rulesPath, dryRun = false, contentField = 'embedding_text' } = {}) {
  const { resolvedPath, documents, invalidRuleIds, missingEmbedTextIds } = await loadStyleGuideRules(rulesPath);
  if (!documents.length || invalidRuleIds.length || missingEmbedTextIds.length) {
    throw new Error('The rules JSON could not be fully read. Use the same rules JSON as the upload.');
  }

  const { settings, index, searchClient } = await openIndex(false);
  if (settings.envName !== 'dev') throw new Error('The style guide upload being removed was in Dev. Load the Dev configuration.');
  const key = getDocumentKey(index);
  const field = index.fields.find(candidate => candidate.name === contentField && candidate.type === 'Edm.String' && !candidate.hidden && !candidate.key);
  if (!field) throw new Error(`Cannot verify uploaded content in index field ${contentField}.`);

  const result = { indexName: INDEX_NAME, envName: settings.envName, rulesFile: basename(resolvedPath), chunks: documents.length, matched: 0, missing: 0, changed: 0, deleted: 0 };
  const matchingIds = [];
  for (let offset = 0; offset < documents.length; offset += BATCH_SIZE) {
    const batch = documents.slice(offset, offset + BATCH_SIZE);
    const states = await Promise.all(batch.map(doc => matchUploadedChunk(searchClient, doc, contentField)));
    for (const [i, state] of states.entries()) {
      if (state === 'matches') matchingIds.push(batch[i].id);
      else result[state]++;
    }
  }
  result.matched = matchingIds.length;
  logProgress({ stage: 'delete-plan', dryRun, ...result });
  if (dryRun) return result;

  for (let offset = 0; offset < matchingIds.length; offset += BATCH_SIZE) {
    const batch = matchingIds.slice(offset, offset + BATCH_SIZE);
    const { results } = await searchClient.deleteDocuments(key, batch, { throwOnAnyFailure: false });
    const byId = new Map(results.map(item => [item.key, item]));
    const failed = [];
    for (const id of batch) {
      const item = byId.get(id);
      if (item?.succeeded) result.deleted++;
      else failed.push(`${id} (${item?.statusCode ?? 'no confirmation'})`);
    }
    logProgress({ stage: 'batch-delete', ...result, failed });
    if (failed.length) throw new Error(`Azure AI Search did not confirm deletion for: ${failed.join(', ')}.`);
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { values } = parseArgs({
      options: {
        'dry-run': { type: 'boolean' },
        'delete-upload': { type: 'boolean' },
        'inspect-index': { type: 'boolean' },
        'content-field': { type: 'string' },
        'vector-field': { type: 'string' },
        rules: { type: 'string' }
      }
    });
    if (values['inspect-index']) {
      logProgress({ stage: 'index-schema', ...await inspectIndex() });
    } else if (values['delete-upload']) {
      const result = await deleteStyleGuideUpload({
        rulesPath: values.rules,
        dryRun: values['dry-run'],
        contentField: values['content-field']
      });
      logProgress({ stage: 'delete-completed', dryRun: values['dry-run'] === true, ...result });
    } else {
      const result = await vectorizeAndUploadStyleGuide({
        rulesPath: values.rules,
        dryRun: values['dry-run'],
        contentField: values['content-field'],
        vectorField: values['vector-field']
      });
      logProgress({ stage: 'completed', dryRun: values['dry-run'] === true, ...result });
    }
  } catch (error) {
    console.error(JSON.stringify({
      kpmsg: { id: 'AI_PORTAL_NOTEBOOK', name: 'styleguideUpload', detail: {
        stage: 'failed', errorCode: error.code, error: error.message
      } }
    }));
    process.exitCode = 1;
  }
}