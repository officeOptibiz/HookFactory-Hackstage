"""Stocare clipuri: bucket privat (R2 / S3, variabilele S3_* din .env) sau, dacă S3_BUCKET lipsește, local în worker/media/."""
import os
import shutil
from pathlib import Path

LOCAL_ROOT = Path(__file__).resolve().parent / "media"


def backend():
    return "s3" if os.getenv("S3_BUCKET") else "local"


def _client():
    import boto3
    from botocore.config import Config
    return boto3.client(
        "s3",
        endpoint_url=os.getenv("S3_ENDPOINT") or None,
        region_name=os.getenv("S3_REGION") or "auto",
        aws_access_key_id=os.getenv("S3_ACCESS_KEY_ID"),
        aws_secret_access_key=os.getenv("S3_SECRET_ACCESS_KEY"),
        # Supabase Storage (și R2) cer adresare path-style: <endpoint>/<bucket>/<key>
        config=Config(s3={"addressing_style": "path"}, signature_version="s3v4",
                      retries={"max_attempts": 5, "mode": "standard"}),
    )


def check():
    """Verifică accesul la bucket fără să scrie nimic (pentru /health și testul de pornire)."""
    if backend() != "s3":
        return {"backend": "local"}
    try:
        _client().list_objects_v2(Bucket=os.environ["S3_BUCKET"], Prefix="clips/", MaxKeys=1)
        return {"backend": "s3", "ok": True}
    except Exception as e:
        return {"backend": "s3", "ok": False, "error": type(e).__name__}


def put(local_path, key, content_type="video/mp4", bucket=None):
    """Urcă fișierul; întoarce storage_key (niciodată un URL public). `bucket`: alt bucket din același
    proiect Supabase (ex. hookfactory-campaigns); implicit S3_BUCKET."""
    if backend() == "s3":
        _client().upload_file(str(local_path), bucket or os.environ["S3_BUCKET"], key, ExtraArgs={"ContentType": content_type})
    else:
        dest = local_path_for(key)
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(local_path, dest)
    return key


def local_path_for(key):
    """Calea locală pentru un storage_key; refuză chei care ies din worker/media/."""
    p = (LOCAL_ROOT / key).resolve()
    if LOCAL_ROOT.resolve() not in p.parents:
        raise ValueError("storage_key invalid")
    return p


def exists(key):
    if backend() == "s3":
        try:
            _client().head_object(Bucket=os.environ["S3_BUCKET"], Key=key)
            return True
        except Exception:  # noqa: BLE001
            return False
    return local_path_for(key).is_file()


def get(key, local_path):
    """Descarcă `key` în `local_path`."""
    if backend() == "s3":
        _client().download_file(os.environ["S3_BUCKET"], key, str(local_path))
    else:
        shutil.copyfile(local_path_for(key), local_path)
    return local_path
