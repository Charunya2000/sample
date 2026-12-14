import json
import logging
import re
import time
from pathlib import Path

import pdfplumber
from langchain_openai import AzureChatOpenAI


# =====================================================
# LOGGING
# =====================================================

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(levelname)s - %(message)s"
)

logger = logging.getLogger(__name__)


# =====================================================
# PROJECT PATHS
# =====================================================

CURRENT_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = Path(__file__).resolve().parents[2]

CONFIG_PATH = PROJECT_ROOT / "config" / "config.properties"

PDF_PATH = CURRENT_DIR / "input" / "KP_STYLE_GUIDE.pdf"

FEW_SHOT_FILE = CURRENT_DIR / "few_shot_examples.json"

OUTPUT_DIR = CURRENT_DIR / "output"

OUTPUT_FILE = OUTPUT_DIR / "styleguide_rules.json"

CHECKPOINT_FILE = OUTPUT_DIR / "styleguide_checkpoint.json"

BLOCKED_FILE = OUTPUT_DIR / "styleguide_blocked_chunks.json"


# =====================================================
# PROCESSING SETTINGS
# =====================================================

START_PAGE = 1
END_PAGE = 25

CHUNK_SIZE = 2500

MAX_RETRIES = 3
RETRY_DELAY = 3

MAX_OUTPUT_TOKENS = 8000

# Resume from your existing checkpoint.
RESUME_FROM_CHECKPOINT = False


# =====================================================
# ALLOWED CATEGORIES
# =====================================================

ALLOWED_CATEGORIES = {
    "terminology",
    "abbreviation",
    "capitalization",
    "grammar",
    "punctuation",
    "formatting",
    "clarity",
    "inclusive_language",
    "brand",
    "medical_terminology",
    "health_insurance",
    "regional",
    "legal_compliance",
    "accessibility",
    "citations",
    "numbers_dates"
}


# =====================================================
# LOAD CONFIGURATION
# =====================================================

def load_config():

    config = {}

    if not CONFIG_PATH.exists():
        raise FileNotFoundError(
            f"Config file not found: {CONFIG_PATH}"
        )

    with open(
        CONFIG_PATH,
        "r",
        encoding="utf-8"
    ) as file:

        for line in file:

            line = line.strip()

            if not line or line.startswith(("#", "!")):
                continue

            if "=" not in line:
                continue

            key, value = line.split("=", 1)

            config[key.strip()] = value.strip()

    logger.info("Configuration loaded successfully")

    return config


# =====================================================
# INITIALIZE AZURE OPENAI
# =====================================================

def initialize_llm(config):

    endpoint = config.get("AZURE_OPENAI_ENDPOINT")
    api_key = config.get("AZURE_OPENAI_API_KEY")
    api_version = config.get("AZURE_OPENAI_API_VERSION")
    deployment = config.get("DEPLOYMENT_NAME_GEN")

    if not all([endpoint, api_key, api_version, deployment]):
        raise ValueError(
            "Missing Azure OpenAI configuration. "
            "Check config/config.properties."
        )

    llm = AzureChatOpenAI(
        azure_endpoint=endpoint,
        api_key=api_key,
        api_version=api_version,
        azure_deployment=deployment,
        temperature=0,
        max_tokens=MAX_OUTPUT_TOKENS,
        max_retries=2
    )

    logger.info(
        "Azure OpenAI initialized: %s",
        deployment
    )

    return llm


# =====================================================
# SYSTEM PROMPT
# =====================================================

SYSTEM_PROMPT = """
You are an expert Style Guide Rule Extraction Agent specializing in RFP proposal quality assurance, editorial standards, healthcare terminology,
brand guidelines, and compliance-related writing rules.

OBJECTIVE

Transform each input style guide passage into the minimum number of distinct, actionable editorial rules for semantic vector search, category-based retrieval,and LLM-based RFP response evaluation.

Preserve all meaningful requirements, restrictions, conditions, and exceptions without unnecessary rule fragmentation or duplication.

1. IDENTIFY AND CONSOLIDATE RULES

- Treat each input passage as one logical unit.
- Default to one consolidated rule per passage.
- Extract multiple rules ONLY when the passage contains genuinely independent editorial requirements.
- Group instructions governing the same terminology,  concept, or writing convention into one rule.
- Consolidate preferred usage, prohibited usage,  conditions, and exceptions into the same rule.
- Do not split rules based on headings, sentences,  paragraphs, examples, or individual instructions.
- Do not combine unrelated editorial requirements.
- Each rule must represent a distinct, independently verifiable editorial validation objective.

2. NON-ACTIONABLE CONTENT GUARDRAIL

Extract rules ONLY when the source establishes explicit, actionable editorial guidance.

Do NOT generate rules from:
- Cross-references such as "See" or "See also".
- Standalone headings, keywords, or glossary terms.
- Definitions without associated writing requirements.
- Informational or explanatory content without a clear editorial validation requirement.
- Incomplete instructions lacking sufficient context.

Do not infer, invent, or supplement missing guidance using general knowledge or external references.

If no actionable requirement exists,return {"rules": []}.

3. GENERATE ACTIONABLE SUMMARY
- Write a concise, self-contained instruction  describing what an RFP reviewer must validate.
- Use direct verbs such as Use, Avoid, Spell out,  Capitalize, Lowercase, Replace, or Verify.
- Include exact terms, acronyms, and product names.
- Preserve mandatory requirements, preferences,  conditions, restrictions, and exceptions.
- Target 20–50 words where practical.
- Avoid vague wording, background explanations,  and unnecessary repetition.
- Ensure the summary is understandable without
  referring to the original passage.

4. ASSIGN CATEGORIES

Assign 1–3 directly relevant categories from:

terminology, abbreviation, capitalization,
grammar, punctuation, formatting, clarity,
inclusive_language, brand, medical_terminology,
health_insurance, regional, legal_compliance,
accessibility, citations, numbers_dates.

- Assign the most relevant category first.
- Add secondary categories only when applicable.
- Do not create new categories.
- Do not categorize based solely on the general
  subject matter of the source.

5. EXTRACT OR GENERATE EXAMPLES

- Provide concise correct and incorrect examples.
- Prefer examples explicitly provided in the source.
- Otherwise generate simple examples directly
  supported by the extracted rule.
- Preserve exact terminology and capitalization.
- Do not introduce unsupported requirements.
- Use null when a reliable example is unavailable.

6. OPTIMIZE FOR SEMANTIC SEARCH

The summary and examples will be embedded for vector and hybrid retrieval.

- Include exact terminology and relevant synonyms explicitly supported by the source.
- Make each rule independently understandable.
- Avoid generic summaries and unrelated keywords.
- Minimize semantic overlap between extracted rules.
- Preserve contextual applicability and exceptions.

7. OUTPUT FORMAT

Return ONLY valid JSON using this structure:

{
  "rules": [
    {
      
      "categories": [
        "terminology",
        "capitalization"
      ],
      "summary": "Concise actionable rule summary",
      "example": {
        "correct": "Compliant usage",
        "incorrect": "Noncompliant usage"
      },
      
    }
  ]
}

OUTPUT RULES

- Prefer one consolidated rule per input passage.
- Split only genuinely independent requirements.
- Eliminate duplicate or semantically overlapping rules.
- Preserve all meaningful restrictions and exceptions.
- Use null for unavailable examples.
- If no actionable rules exist, return {"rules": []}.
- Do not include explanations outside JSON.

8. FINAL QUALITY VALIDATION

Before returning JSON, verify:

1. Every rule is explicitly supported by the source.
2. Every summary defines a verifiable editorial requirement.
3. Related instructions are consolidated appropriately.
4. No duplicate or overlapping rules exist.
5. All conditions, restrictions, and exceptions are preserved.
6. Categories accurately reflect the actual rule.
7. Examples demonstrate compliant and noncompliant usage.
8. Summaries are independently understandable and searchable.
9. No rules are generated from headings, cross-references,   or non-actionable informational content.
10. No unsupported assumptions or inferred rules exist.

If multiple rules can be consolidated without losing independent requirements, merge them.

If a rule cannot be validated directly against the source passage, discard it.

FINAL PRINCIPLE
-Extract the minimum number of distinct, independently actionable rules necessary to preserve all explicit editorial requirements.
-Prioritize rule completeness and accuracy over rule quantity.
-Return only the final validated JSON.
"""


# =====================================================
# LOAD FEW-SHOT EXAMPLES
# =====================================================

def load_few_shot_examples():

    if not FEW_SHOT_FILE.exists():
        raise FileNotFoundError(
            f"Few-shot JSON not found: {FEW_SHOT_FILE}"
        )

    with open(
        FEW_SHOT_FILE,
        "r",
        encoding="utf-8"
    ) as file:

        data = json.load(file)

    if isinstance(data, dict):
        data = [data]

    if not isinstance(data, list):
        raise ValueError(
            "Few-shot examples must be a JSON list or object."
        )

    examples = []

    for group in data:

        if not isinstance(group, dict):
            continue

        if "input" in group and "output" in group:

            examples.append({
                "input": group["input"],
                "output": group["output"]
            })

            continue

        for rule in group.get("rules", []):

            if not isinstance(rule, dict):
                continue

            source_rule = rule.get("rule", "")

            if not source_rule:
                continue

            examples.append({
                "input": source_rule,
                "output": {
                    "rules": [
                        {
                            "rule_id": "SG-001",
                            "categories": rule.get(
                                "categories", []
                            ),
                            "summary": rule.get(
                                "rule", ""
                            ),
                            "example": rule.get(
                                "example", {}
                            ),
                            "content": source_rule
                        }
                    ]
                }
            })

    if not examples:
        raise ValueError(
            "No usable few-shot examples found."
        )

    logger.info(
        "Loaded %s few-shot examples",
        len(examples)
    )

    return examples


# =====================================================
# BUILD FEW-SHOT CONTEXT
# =====================================================

def build_few_shot_context(examples):

    context = """
The following examples demonstrate editorial rule
extraction and category classification.

Use them as reference examples only.

Do not include example rules unless they independently
appear in the actual PDF content.

"""

    for index, example in enumerate(examples, start=1):

        context += f"""
EXAMPLE {index}

STYLE GUIDE INPUT:

{example["input"]}

EXPECTED JSON OUTPUT:

{json.dumps(
    example["output"],
    indent=2,
    ensure_ascii=False
)}

"""

    return context


# =====================================================
# NORMALIZE TEXT
# =====================================================

def normalize_text(text):

    if not isinstance(text, str):
        return ""

    return re.sub(
        r"\s+",
        " ",
        text
    ).strip().lower()


# =====================================================
# EXTRACT PDF PAGES
# =====================================================

def extract_pdf_pages(
    pdf_path,
    start_page=1,
    end_page=None
):

    pages = []

    with pdfplumber.open(pdf_path) as pdf:

        total_pages = len(pdf.pages)

        if end_page is None:
            end_page = total_pages

        if not (
            1 <= start_page <= end_page <= total_pages
        ):
            raise ValueError(
                f"Invalid page range {start_page}-{end_page}. "
                f"PDF contains {total_pages} pages."
            )

        logger.info(
            "Total PDF pages: %s",
            total_pages
        )

        for page_number in range(
            start_page,
            end_page + 1
        ):

            page = pdf.pages[page_number - 1]

            page_text = page.extract_text() or ""

            if not page_text.strip():

                logger.warning(
                    "No text found on page %s",
                    page_number
                )

                continue

            pages.append({
                "page_number": page_number,
                "text": page_text
            })

    return pages


# =====================================================
# CHUNK PDF TEXT
# =====================================================

def chunk_text(text, chunk_size=CHUNK_SIZE):

    if not text.strip():
        return []

    if len(text) <= chunk_size:
        return [text]

    chunks = []

    lines = text.splitlines(keepends=True)

    current_chunk = ""

    for line in lines:

        if len(current_chunk) + len(line) <= chunk_size:

            current_chunk += line
            continue

        if current_chunk.strip():
            chunks.append(current_chunk)

        current_chunk = ""

        while len(line) > chunk_size:

            chunks.append(line[:chunk_size])
            line = line[chunk_size:]

        current_chunk = line

    if current_chunk.strip():
        chunks.append(current_chunk)

    return chunks


# =====================================================
# CONTENT FILTER DETECTION
# =====================================================

def is_content_filter_error(error):

    message = str(error).lower()

    return any(
        phrase in message
        for phrase in [
            "content filter",
            "content_filter",
            "responsibleaipolicyviolation"
        ]
    )


# =====================================================
# EXTRACT RULES USING LLM
# =====================================================

def extract_rules_from_text(
    llm,
    text,
    few_shot_context
):

    user_prompt = f"""
{few_shot_context}

Extract every independent actionable editorial rule
from the following actual style guide content.

Only STYLE GUIDE CONTENT is the source.

STYLE GUIDE CONTENT:

{text}
"""

    for attempt in range(1, MAX_RETRIES + 1):

        try:

            response = llm.invoke([
                ("system", SYSTEM_PROMPT),
                ("human", user_prompt)
            ])

            finish_reason = response.response_metadata.get(
                "finish_reason"
            )

            if finish_reason == "length":
                raise ValueError(
                    "LLM output was truncated"
                )

            response_text = response.content

            if not isinstance(response_text, str):
                raise ValueError(
                    "Unexpected LLM response type"
                )

            response_text = response_text.strip()

            response_text = re.sub(
                r"^```(?:json)?\s*",
                "",
                response_text
            )

            response_text = re.sub(
                r"\s*```$",
                "",
                response_text
            )

            result = json.loads(response_text)

            if not isinstance(result, dict):
                raise ValueError(
                    "LLM response must be a JSON object"
                )

            rules = result.get("rules", [])

            if not isinstance(rules, list):
                raise ValueError(
                    "LLM response rules must be a list"
                )

            return rules

        except Exception as error:

            # Azure content-filter errors should not
            # trigger repeated identical requests.
            if is_content_filter_error(error):

                logger.error(
                    "Azure content filter blocked this chunk: %s",
                    error
                )

                return None

            logger.warning(
                "LLM attempt %s/%s failed: %s",
                attempt,
                MAX_RETRIES,
                error
            )

            if attempt == MAX_RETRIES:
                raise

            time.sleep(RETRY_DELAY * attempt)


# =====================================================
# ATOMIC JSON SAVE
# =====================================================

def write_json_atomic(path, data):

    path.parent.mkdir(
        parents=True,
        exist_ok=True
    )

    temporary_path = path.with_name(
        path.name + ".tmp"
    )

    with open(
        temporary_path,
        "w",
        encoding="utf-8"
    ) as file:

        json.dump(
            data,
            file,
            indent=2,
            ensure_ascii=False
        )

    temporary_path.replace(path)


# =====================================================
# SAVE CHECKPOINT
# =====================================================

def save_checkpoint(
    rules,
    blocked_chunks,
    last_completed_page,
    pdf_path,
    start_page,
    end_page
):

    pdf_path = Path(pdf_path).resolve()

    checkpoint_data = {
        "pdf_path": str(pdf_path),
        "pdf_size": pdf_path.stat().st_size,
        "start_page": start_page,
        "end_page": end_page,
        "last_completed_page": last_completed_page,
        "rules": rules,
        "blocked_chunks": blocked_chunks
    }

    write_json_atomic(
        CHECKPOINT_FILE,
        checkpoint_data
    )

    logger.info(
        "Checkpoint saved after page %s",
        last_completed_page
    )


# =====================================================
# LOAD CHECKPOINT
# =====================================================

def load_checkpoint():

    if not CHECKPOINT_FILE.exists():
        return None

    with open(
        CHECKPOINT_FILE,
        "r",
        encoding="utf-8"
    ) as file:

        data = json.load(file)

    if not isinstance(data, dict):
        raise ValueError(
            "Invalid checkpoint structure"
        )

    if not isinstance(data.get("rules"), list):
        raise ValueError(
            "Checkpoint rules must be a list"
        )

    return data


# =====================================================
# PROCESS STYLE GUIDE
# =====================================================

def process_styleguide(
    pdf_path,
    start_page=1,
    end_page=None
):

    config = load_config()

    llm = initialize_llm(config)

    examples = load_few_shot_examples()

    few_shot_context = build_few_shot_context(
        examples
    )

    pages = extract_pdf_pages(
        pdf_path,
        start_page,
        end_page
    )

    all_rules = []
    blocked_chunks = []

    seen_rules = set()

    rule_counter = 1

    processing_start_page = start_page

    # =================================================
    # RESUME FROM CHECKPOINT
    # =================================================

    if RESUME_FROM_CHECKPOINT:

        checkpoint = load_checkpoint()

        if checkpoint:

            current_pdf = Path(pdf_path).resolve()

            saved_pdf_path = checkpoint.get("pdf_path")
            saved_pdf_size = checkpoint.get("pdf_size")

            # Older checkpoints may not have metadata.
            # In that case, require manual confirmation
            # that the checkpoint belongs to this PDF.
            if saved_pdf_path is not None:
                if Path(saved_pdf_path).resolve() != current_pdf:
                    raise ValueError(
                        "Checkpoint belongs to a different PDF"
                    )

            if saved_pdf_size is not None:
                if saved_pdf_size != current_pdf.stat().st_size:
                    raise ValueError(
                        "PDF size differs from checkpoint"
                    )

            if checkpoint.get("start_page", start_page) != start_page:
                raise ValueError(
                    "Checkpoint start page differs"
                )

            if checkpoint.get("end_page", end_page) != end_page:
                raise ValueError(
                    "Checkpoint end page differs"
                )

            all_rules = checkpoint["rules"]

            blocked_chunks = checkpoint.get(
                "blocked_chunks",
                []
            )

            if not isinstance(blocked_chunks, list):
                raise ValueError(
                    "Checkpoint blocked_chunks must be a list"
                )

            last_completed_page = checkpoint[
                "last_completed_page"
            ]

            processing_start_page = max(
                start_page,
                last_completed_page + 1
            )

            # Continue IDs from the largest existing ID.
            existing_numbers = []

            for rule in all_rules:

                rule_id = rule.get("rule_id", "")

                match = re.fullmatch(
                    r"SG-(\d+)",
                    rule_id
                )

                if match:
                    existing_numbers.append(
                        int(match.group(1))
                    )

                normalized_content = normalize_text(
                    rule.get("content", "")
                )

                if normalized_content:
                    seen_rules.add(normalized_content)

            rule_counter = max(
                existing_numbers,
                default=0
            ) + 1

            logger.info(
                "Resuming from page %s with %s saved rules",
                processing_start_page,
                len(all_rules)
            )

    # =================================================
    # PROCESS EACH PAGE
    # =================================================

    for page in pages:

        page_number = page["page_number"]

        if page_number < processing_start_page:
            continue

        logger.info(
            "Processing PDF page %s",
            page_number
        )

        chunks = chunk_text(page["text"])

        page_llm_count = 0
        page_accepted_count = 0
        page_rejected_count = 0
        page_duplicate_count = 0
        page_blocked_count = 0

        for chunk_number, chunk in enumerate(
            chunks,
            start=1
        ):

            logger.info(
                "Page %s, chunk %s/%s",
                page_number,
                chunk_number,
                len(chunks)
            )

            extracted_rules = extract_rules_from_text(
                llm,
                chunk,
                few_shot_context
            )

            # =========================================
            # HANDLE CONTENT FILTER
            # =========================================

            if extracted_rules is None:

                page_blocked_count += 1

                blocked_record = {
                    "page_number": page_number,
                    "chunk_number": chunk_number,
                    "reason": "Azure OpenAI content filter"
                }

                blocked_chunks.append(blocked_record)

                logger.warning(
                    "Content filter blocked page %s, chunk %s. "
                    "Continuing with next chunk.",
                    page_number,
                    chunk_number
                )

                continue

            page_llm_count += len(extracted_rules)

            logger.info(
                "LLM returned %s rules",
                len(extracted_rules)
            )

            # =========================================
            # VALIDATE RULES
            # =========================================

            for rule in extracted_rules:

                if not isinstance(rule, dict):
                    page_rejected_count += 1
                    continue

                categories = rule.get(
                    "categories", []
                )

                summary = rule.get(
                    "summary", ""
                )

                content = rule.get(
                    "content", ""
                )

                example = rule.get(
                    "example", {}
                )

                if not isinstance(categories, list):
                    page_rejected_count += 1
                    continue

                categories = [
                    category
                    for category in categories
                    if isinstance(category, str)
                    and category in ALLOWED_CATEGORIES
                ][:3]

                if not categories:
                    page_rejected_count += 1
                    continue

                if not isinstance(summary, str):
                    page_rejected_count += 1
                    continue

                if not isinstance(content, str):
                    page_rejected_count += 1
                    continue

                if not summary.strip() or not content.strip():
                    page_rejected_count += 1
                    continue

                # =====================================
                # VERIFY ORIGINAL SOURCE TEXT
                # =====================================

                normalized_content = normalize_text(content)
                normalized_chunk = normalize_text(chunk)

                if normalized_content not in normalized_chunk:

                    logger.warning(
                        "Source verification failed on "
                        "page %s, chunk %s",
                        page_number,
                        chunk_number
                    )

                    page_rejected_count += 1
                    continue

                # =====================================
                # REMOVE DUPLICATES
                # =====================================

                if normalized_content in seen_rules:

                    page_duplicate_count += 1
                    continue

                seen_rules.add(normalized_content)

                if not isinstance(example, dict):
                    example = {}

                # =====================================
                # BUILD FINAL RULE
                # =====================================

                final_rule = {
                    "rule_id": f"SG-{rule_counter:05d}",
                    "categories": categories,
                    "summary": summary.strip(),
                    "example": {
                        "correct": example.get("correct"),
                        "incorrect": example.get("incorrect")
                    },
                    "content": content,
                    "page_number": page_number
                }

                all_rules.append(final_rule)

                page_accepted_count += 1

                logger.info(
                    "Accepted %s from page %s",
                    final_rule["rule_id"],
                    page_number
                )

                rule_counter += 1

        # =============================================
        # PAGE SUMMARY
        # =============================================

        logger.info(
            "Page %s summary: "
            "LLM=%s, Accepted=%s, Rejected=%s, "
            "Duplicates=%s, Blocked=%s",
            page_number,
            page_llm_count,
            page_accepted_count,
            page_rejected_count,
            page_duplicate_count,
            page_blocked_count
        )

        # Save progress after each completed page.
        save_checkpoint(
            all_rules,
            blocked_chunks,
            page_number,
            pdf_path,
            start_page,
            end_page
        )

    return {
        "rules": all_rules,
        "blocked_chunks": blocked_chunks
    }


# =====================================================
# SAVE FINAL JSON
# =====================================================

def save_rules(data):

    # Keep the rules JSON compatible with the existing
    # JavaScript vectorization and upload workflow.
    write_json_atomic(
        OUTPUT_FILE,
        {"rules": data["rules"]}
    )

    # Store blocked chunks separately for review.
    write_json_atomic(
        BLOCKED_FILE,
        {"blocked_chunks": data["blocked_chunks"]}
    )

    logger.info(
        "Final rules saved: %s",
        OUTPUT_FILE
    )

    logger.info(
        "Blocked chunks saved: %s",
        BLOCKED_FILE
    )


# =====================================================
# LOAD SAVED JSON
# =====================================================

def load_saved_rules():

    if not OUTPUT_FILE.exists():
        raise FileNotFoundError(
            f"JSON file not found: {OUTPUT_FILE}"
        )

    with open(
        OUTPUT_FILE,
        "r",
        encoding="utf-8"
    ) as file:

        data = json.load(file)

    if not isinstance(data, dict):
        raise ValueError(
            "Invalid JSON structure"
        )

    rules = data.get("rules")

    if not isinstance(rules, list):
        raise ValueError(
            "Rules array missing"
        )

    logger.info(
        "Loaded %s saved rules",
        len(rules)
    )

    return data


# =====================================================
# MAIN EXECUTION
# =====================================================

if __name__ == "__main__":

    try:

        if not PDF_PATH.exists():
            raise FileNotFoundError(
                f"PDF not found: {PDF_PATH}"
            )

        logger.info(
            "Starting full PDF style guide ingestion"
        )

        logger.info(
            "PDF path: %s",
            PDF_PATH
        )

        result = process_styleguide(
            PDF_PATH,
            start_page=START_PAGE,
            end_page=END_PAGE
        )

        save_rules(result)

        saved_data = load_saved_rules()

        logger.info(
            "Successfully saved %s rules",
            len(saved_data["rules"])
        )

        logger.info(
            "Total blocked chunks: %s",
            len(result["blocked_chunks"])
        )

        logger.info(
            "Rules output: %s",
            OUTPUT_FILE
        )

        logger.info(
            "Blocked chunks output: %s",
            BLOCKED_FILE
        )

    except Exception:

        logger.exception(
            "Style guide ingestion failed"
        )

        raise