"""Apel LLM cu output JSON validat. Provider ales din LLM_PROVIDER=openai|none (implicit: openai dacă există cheie)."""
import json
import os

import jsonschema


def provider():
    p = os.getenv("LLM_PROVIDER")
    if p:
        return p
    return "openai" if os.getenv("OPENAI_API_KEY") else "none"


def chat_json(system, user, schema, name="result", retries=2, check=None, model=None):
    """Întoarce un dict valid după `schema` (și după `check`, dacă e dat: întoarce un mesaj de eroare sau None).

    Reîncearcă la JSON invalid sau respins de `check`; ridică excepție dacă tot nu iese.
    """
    p = provider()
    if p != "openai":
        raise RuntimeError(f"LLM_PROVIDER nesuportat sau dezactivat: {p}")

    from openai import OpenAI
    client = OpenAI()
    model = model or os.getenv("LLM_MODEL", "gpt-5.4-mini")
    messages = [{"role": "system", "content": system}, {"role": "user", "content": user}]
    last_err = None
    for _ in range(retries + 1):
        resp = client.chat.completions.create(
            model=model,
            messages=messages,
            response_format={"type": "json_schema", "json_schema": {"name": name, "schema": schema, "strict": True}},
        )
        text = resp.choices[0].message.content or ""
        try:
            data = json.loads(text)
            jsonschema.validate(data, schema)
        except (json.JSONDecodeError, jsonschema.ValidationError) as e:
            last_err = f"JSON invalid ({e}). Trimite din nou, strict după schemă."
        else:
            last_err = check(data) if check else None
            if not last_err:
                return data
        messages += [{"role": "assistant", "content": text}, {"role": "user", "content": last_err}]
    raise RuntimeError(f"LLM-ul nu a întors JSON valid după {retries + 1} încercări: {last_err}")
