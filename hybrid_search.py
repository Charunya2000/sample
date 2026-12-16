import json
import math
import re
from typing import Any, Dict
import os
from app._getConfig import setProcessEnvironment

from app.config import Config

global_config = Config()

from app.cmat.category_extract import (
    initialize_llm,
    extract_categories
)

from langchain_openai import AzureOpenAIEmbeddings

from azure.core.credentials import AzureKeyCredential
from azure.search.documents import SearchClient
from azure.search.documents.indexes import SearchIndexClient
from azure.search.documents.models import VectorizedQuery


# =====================================================
# SEARCH SETTINGS
# =====================================================

INDEX_NAME = "cmat-styleguide"

TOP_K = 10
CANDIDATE_LIMIT = 100

CONTENT_FIELD = "embedding_text"
VECTOR_FIELD = "content_vector"
CATEGORY_FIELD = "categories"
RULE_ID_FIELD = "rule_id"


# =====================================================
# INITIALIZE AZURE OPENAI EMBEDDINGS
# =====================================================

def initialize_embeddings(config):

    return AzureOpenAIEmbeddings(
        model=config.DEPLOYMENT_NAME_EMBED,
        azure_deployment=config.DEPLOYMENT_NAME_EMBED,
        azure_endpoint=config.AZURE_OPENAI_ENDPOINT,
        api_key=config.AZURE_OPENAI_API_KEY,
        openai_api_version=config.AZURE_OPENAI_API_VERSION
    )


# =====================================================
# INITIALIZE AZURE AI SEARCH
# =====================================================

def initialize_search():

    search_key = global_config.SEARCH_KEY
    search_endpoint = global_config.SEARCH_ENDPOINT

    if not search_endpoint or not search_endpoint.strip():
        raise ValueError(
            "Azure AI Search endpoint is missing in Config."
        )

    if not search_key or not search_key.strip():
        raise ValueError(
            "Azure AI Search API key is missing in Config."
        )

    search_endpoint = search_endpoint.strip().rstrip("/")
    search_key = search_key.strip()

    if not search_endpoint.startswith("https://"):
        raise ValueError(
            "SEARCH_ENDPOINT must be a valid HTTPS URL."
        )

    credential = AzureKeyCredential(
        search_key
    )

    search_client = SearchClient(
        endpoint=search_endpoint,
        index_name="cmat-styleguide",
        credential=credential
    )

    index_client = SearchIndexClient(
        endpoint=search_endpoint,
        credential=credential
    )

    return search_client, index_client
# =====================================================
# VALIDATE INDEX FIELDS
# =====================================================

def get_index_mapping(index):

    fields = {
        field.name: field
        for field in index.fields
    }

    required_fields = [
        RULE_ID_FIELD,
        CONTENT_FIELD,
        VECTOR_FIELD,
        CATEGORY_FIELD
    ]

    missing_fields = [
        field
        for field in required_fields
        if field not in fields
    ]

    if missing_fields:
        print("Available index fields:")
        for field in index.fields:
            print(field.name, field.type)

        raise ValueError(
            f"Missing index fields: {missing_fields}"
    )

    if not fields[RULE_ID_FIELD].key:
        raise ValueError(
            f"'{RULE_ID_FIELD}' must be the document key."
        )

    if not fields[CONTENT_FIELD].searchable:
        raise ValueError(
            f"'{CONTENT_FIELD}' must be searchable."
        )

    if not fields[CATEGORY_FIELD].filterable:
        raise ValueError(
            f"'{CATEGORY_FIELD}' must be filterable."
        )

    category_type = str(
        fields[CATEGORY_FIELD].type
    )

    if category_type != "Collection(Edm.String)":
        raise ValueError(
            f"'{CATEGORY_FIELD}' must be "
            "Collection(Edm.String)."
        )

    vector_field = fields[VECTOR_FIELD]

    dimensions = getattr(
        vector_field,
        "vector_search_dimensions",
        None
    )

    if not dimensions:
        raise ValueError(
            f"'{VECTOR_FIELD}' is not configured "
            "as a vector field."
        )

    for field_name in [
        RULE_ID_FIELD,
        CONTENT_FIELD,
        CATEGORY_FIELD
    ]:
        if getattr(
            fields[field_name],
            "hidden",
            False
        ):
            raise ValueError(
                f"'{field_name}' must be retrievable."
            )

    return {
        "key": RULE_ID_FIELD,
        "content": CONTENT_FIELD,
        "vector": VECTOR_FIELD,
        "categories": CATEGORY_FIELD,
        "dimensions": dimensions
    }


# =====================================================
# GENERATE RESPONSE EMBEDDING
# =====================================================

def generate_response_embedding(
    response,
    embeddings
):

    if not isinstance(response, str) or not response.strip():
        raise ValueError(
            "RFP response cannot be empty."
        )

    response_embedding = embeddings.embed_query(
        response
    )

    if not response_embedding:
        raise ValueError(
            "Response embedding generation failed."
        )

    if not all(
        isinstance(value, (int, float))
        and math.isfinite(value)
        for value in response_embedding
    ):
        raise ValueError(
            "Response embedding contains invalid values."
        )

    return response_embedding


# =====================================================
# BUILD CATEGORY FILTER
# =====================================================

def build_category_filter(categories):

    if not categories:
        return None

    delimiter = "|"

    escaped = delimiter.join(
        category.replace("'", "''")
        for category in categories
    )

    filter_expr = (
        "categories/any("
        f"c: search.in(c, '{escaped}', '{delimiter}')"
        ")"
    )

    return filter_expr


# =====================================================
# EXTRACT SUMMARY AND EXAMPLES
# =====================================================

def extract_rule_content(embedding_text):

    if not isinstance(embedding_text, str):
        return {
            "summary": None,
            "example": {
                "correct": None,
                "incorrect": None
            }
        }

    summary_match = re.search(
        r"Summary:\s*(.*?)"
        r"(?=Example \(correct\):|$)",
        embedding_text,
        re.DOTALL | re.IGNORECASE
    )

    correct_match = re.search(
        r"Example \(correct\):\s*(.*?)"
        r"(?=Example \(incorrect\):|$)",
        embedding_text,
        re.DOTALL | re.IGNORECASE
    )

    incorrect_match = re.search(
        r"Example \(incorrect\):\s*(.*)$",
        embedding_text,
        re.DOTALL | re.IGNORECASE
    )

    return {
        "summary": (
            summary_match.group(1).strip()
            if summary_match
            else None
        ),
        "example": {
            "correct": (
                correct_match.group(1).strip()
                if correct_match
                else None
            ),
            "incorrect": (
                incorrect_match.group(1).strip()
                if incorrect_match
                else None
            )
        }
    }


# =====================================================
# EXTRACT RULE FROM SEARCH DOCUMENT
# =====================================================

def extract_rule_from_document(
    document,
    categories
):

    rule_id = document.get(
        RULE_ID_FIELD
    )

    if not rule_id:
        return None

    rule_categories = document.get(
        CATEGORY_FIELD,
        []
    )

    if not isinstance(rule_categories, list):
        rule_categories = []

    matched_categories = [
        category
        for category in categories
        if category in rule_categories
    ]

    if not matched_categories:
        return None

    embedding_text = document.get(
        CONTENT_FIELD,
        ""
    )

    rule_content = extract_rule_content(
        embedding_text
    )

    return {
        "rule_id": rule_id,
        "categories": rule_categories,
        "matched_categories": matched_categories,
        "summary": rule_content["summary"],
        "example": rule_content["example"],
        "search_score": document.get(
            "@search.score"
        )
    }


# =====================================================
# HYBRID SEARCH WITH CATEGORY FILTER
# =====================================================

def hybrid_search(
    question: str,
    response: str,
    top_k: int = TOP_K,
    candidate_limit: int = CANDIDATE_LIMIT
) -> Dict[str, Any]:

    # =================================================
    # STEP 1: VALIDATE INPUT
    # =================================================

    if not isinstance(question, str):
        raise ValueError(
            "RFP question must be a string."
        )

    if not isinstance(response, str) or not response.strip():
        raise ValueError(
            "RFP response cannot be empty."
        )

    if (
        not isinstance(top_k, int)
        or isinstance(top_k, bool)
        or not 1 <= top_k <= 10
    ):
        raise ValueError(
            "top_k must be between 1 and 10."
        )

    if (
        not isinstance(candidate_limit, int)
        or isinstance(candidate_limit, bool)
        or not top_k <= candidate_limit <= 1000
    ):
        raise ValueError(
            "candidate_limit must be between top_k and 1000."
        )

    # =================================================
    # STEP 2: EXTRACT CATEGORIES USING LLM
    # =================================================

    llm = initialize_llm()

    category_result = extract_categories(
        llm=llm,
        question=question,
        response=response
    )

    categories = category_result["categories"]

    if not categories:
        return {
            "categories": [],
            "matched_rules": []
        }

    # =================================================
    # STEP 3: BUILD CATEGORY FILTER
    # =================================================

    filter_expr = build_category_filter(
        categories
    )

    # =================================================
    # STEP 4: INITIALIZE CONFIGURATION
    # =================================================

    config = Config()

    embeddings = initialize_embeddings(
        config
    )

    search_client, index_client = initialize_search()

    # =================================================
    # STEP 5: VALIDATE INDEX SCHEMA
    # =================================================

    index = index_client.get_index(
        INDEX_NAME
    )

    mapping = get_index_mapping(
        index
    )

    # =================================================
    # STEP 6: GENERATE RESPONSE EMBEDDING
    # =================================================

    response_embedding = generate_response_embedding(
        response=response,
        embeddings=embeddings
    )

    if len(response_embedding) != mapping["dimensions"]:
        raise ValueError(
            "Embedding dimension mismatch. "
            f"Expected {mapping['dimensions']}, "
            f"received {len(response_embedding)}."
        )

    # =================================================
    # STEP 7: BUILD VECTOR QUERY
    # =================================================

    vector_query = VectorizedQuery(
        vector=response_embedding,
        k_nearest_neighbors=candidate_limit,
        fields=mapping["vector"]
    )

    # =================================================
    # STEP 8: EXECUTE FILTERED HYBRID SEARCH
    # =================================================

    search_results = search_client.search(
        search_text=response,
        vector_queries=[
            vector_query
        ],
        filter=filter_expr,
        vector_filter_mode="preFilter",
        top=top_k,
        select=[
            RULE_ID_FIELD,
            CONTENT_FIELD,
            CATEGORY_FIELD
        ]
    )

    # =================================================
    # STEP 9: EXTRACT MATCHED RULES
    # =================================================

    matched_rules = []

    for document in search_results:

        rule = extract_rule_from_document(
            document=document,
            categories=categories
        )

        if rule is None:
            continue

        matched_rules.append(
            rule
        )

        if len(matched_rules) >= top_k:
            break

    # =================================================
    # STEP 10: RETURN FINAL RESULT
    # =================================================

    return {
        "categories": categories,
        "matched_rules": matched_rules
    }


# =====================================================
# MAIN EXECUTION - MANUAL TESTING
# =====================================================

if __name__ == "__main__":

    question = (
        "Provide your evidence of financial incentives, contractual strategies, or care models that reduce medically unnecessary C sections."
    )

    response = (
        "Pregnant patients work with their care teams using our shared decision-making model to determine the best birth plan for their unique clinical needs, including the use of c[SS24.1]-sections when appropriate. The decision to have a c-section, like other medical decisions, is made only after careful consideration and consultation between the physician and the patient as to the best course of action for both the mother and baby. Through the deployment of evidence-based safety guidelines on supporting vaginal birth, program-wide education on fetal assessment monitoring, and the application of data driven performance improvement, we continue to focus on the reduction of unnecessary c-sections. In our value-based model, we achieve this through evidence-based practices rather than the use of payment incentives."
    )

    result = hybrid_search(
        question=question,
        response=response,
        top_k=10,
        candidate_limit=100
    )

    print(
        json.dumps(
            result,
            indent=2,
            ensure_ascii=False
        )
    )