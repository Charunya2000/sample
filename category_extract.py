import json
import re
import time

from app.config import Config
from langchain_openai import AzureChatOpenAI
from langchain_core.messages import SystemMessage, HumanMessage


# =====================================================
# PROCESSING SETTINGS
# =====================================================

MAX_RETRIES = 3
RETRY_DELAY = 3
MAX_OUTPUT_TOKENS = 2000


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
# INITIALIZE AZURE OPENAI
# =====================================================

def initialize_llm():

    global_config = Config()

    llm = AzureChatOpenAI(
        azure_endpoint=global_config.AZURE_OPENAI_ENDPOINT,
        api_key=global_config.AZURE_OPENAI_API_KEY,
        api_version=global_config.AZURE_OPENAI_API_VERSION,
        deployment_name=global_config.DEPLOYMENT_NAME_GEN,
        temperature=0,
        max_tokens=MAX_OUTPUT_TOKENS,
        timeout=None,
        streaming=False
    )

    return llm


# =====================================================
# SYSTEM PROMPT
# =====================================================

SYSTEM_PROMPT = """
You are an expert RFP Style Guide Classification Agent.


OBJECTIVE:
Analyze the RFP question and response to identify all
relevant style guide categories that should be evaluated
for writing quality, terminology, formatting, and compliance.


INSTRUCTIONS:


1. Analyze the RFP response using the question as context.


2. Identify all applicable review categories from:
 - terminology
 - abbreviation
 - capitalization
 - grammar
 - punctuation
 - formatting
 - clarity
 - inclusive_language
 - brand
 - medical_terminology
 - health_insurance
 - regional
 - legal_compliance
 - accessibility
 - citations
 - numbers_dates


3. Select multiple categories when applicable.
 Do not limit the number of categories.


4. Identify categories based on the content, terminology,
 context, and potential style guide rules that may apply.


5. Include categories requiring validation even when
 the response appears correct.


6. Avoid unrelated categories. Do not invent categories.


7. Prioritize comprehensive category coverage to
 minimize missing applicable style guide rules.


CATEGORY GUIDELINES:


terminology:
Check preferred, prohibited, and context-specific terminology.


abbreviation:
Verify acronym expansion, first-reference usage,
and approved abbreviations.


capitalization:
Check capitalization of names, titles, products,
and general terminology.


grammar:
Identify grammatical errors, incorrect sentence
structure, and agreement issues.


punctuation:
Check punctuation, hyphenation, apostrophes,
and punctuation consistency.


formatting:
Verify headings, lists, emphasis, spacing,
and document formatting conventions.


clarity:
Identify ambiguous, confusing, unnecessarily complex,
or wordy language without changing intended meaning.


inclusive_language:
Check for noninclusive, biased, or potentially
insensitive language.


brand:
Verify approved organization names, product names,
brand terminology, and naming conventions.


medical_terminology:
Check accurate and consistent usage of medical
and clinical terminology.


health_insurance:
Verify appropriate insurance, benefits, coverage,
and plan terminology.


regional:
Apply region-specific language, terminology,
and formatting conventions.


legal_compliance:
Check prescribed legal wording, disclaimers,
and legal terminology for style compliance only.


accessibility:
Check readability, accessible wording, and
applicable document accessibility conventions.


citations:
Verify citation presence, placement, and formatting
against supplied style requirements.


numbers_dates:
Check formatting of numbers, dates, percentages,
currency, time, measurements, and phone numbers.


OUTPUT:


Return only valid JSON.


{
 "categories": [
 "terminology",
 "abbreviation",
 "health_insurance",
 "clarity"
 ]
}
"""


# =====================================================
# EXTRACT CATEGORIES USING LLM
# =====================================================

def extract_categories(
    llm,
    question,
    response
):

    if not isinstance(question, str):
        raise ValueError(
            "RFP question must be a string."
        )

    if not isinstance(response, str):
        raise ValueError(
            "RFP response must be a string."
        )

    if not response.strip():
        raise ValueError(
            "RFP response cannot be empty."
        )

    user_prompt = json.dumps(
        {
            "question": question,
            "response": response
        },
        ensure_ascii=False
    )

    for attempt in range(1, MAX_RETRIES + 1):

        try:

            llm_response = llm.invoke(
                [
                    SystemMessage(
                        content=SYSTEM_PROMPT
                    ),
                    HumanMessage(
                        content=user_prompt
                    )
                ]
            )

            finish_reason = (
                llm_response.response_metadata.get(
                    "finish_reason"
                )
            )

            if finish_reason == "length":
                raise ValueError(
                    "LLM response was truncated."
                )

            response_text = llm_response.content

            if not isinstance(response_text, str):
                raise ValueError(
                    "Unexpected LLM response type."
                )

            response_text = response_text.strip()

            # Remove optional Markdown code fences

            response_text = re.sub(
                r"^```(?:json)?\s*",
                "",
                response_text,
                flags=re.IGNORECASE
            )

            response_text = re.sub(
                r"\s*```$",
                "",
                response_text
            )

            result = json.loads(
                response_text.strip()
            )

            if not isinstance(result, dict):
                raise ValueError(
                    "LLM output must be a JSON object."
                )

            categories = result.get(
                "categories"
            )

            if not isinstance(categories, list):
                raise ValueError(
                    "Categories must be a JSON array."
                )

            # Validate extracted categories

            invalid_categories = [
                category
                for category in categories
                if not isinstance(category, str)
                or category not in ALLOWED_CATEGORIES
            ]

            if invalid_categories:
                raise ValueError(
                    f"Invalid categories: {invalid_categories}"
                )

            # Remove duplicate categories

            categories = list(
                dict.fromkeys(categories)
            )

            return {
                "categories": categories
            }

        except Exception:

            if attempt == MAX_RETRIES:
                raise

            time.sleep(
                RETRY_DELAY * attempt
            )