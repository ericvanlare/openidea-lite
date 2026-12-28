"""Local, opt-in Apple Notary API upload. Only the signer needs the optional SDKs."""

import base64
from contextlib import closing
import hashlib
import http.client
import json
import os
import re
import time
from uuid import UUID

from lite.nightly import check


def send(image, keys, reservation, notary):
    import boto3
    from botocore.config import Config
    import jwt

    key, = keys.glob("AuthKey_*.p8")
    issuer = keys / "issuer.txt"
    for path in (keys.parent, keys, key, issuer):
        check(not path.is_symlink() and path.stat().st_uid == os.getuid() and not path.stat().st_mode & 0o077,
              "Notary API storage must be private")
    check(key.is_file() and key.stat().st_nlink == 1 and issuer.is_file(), "Unsafe Notary API files")
    kid = re.fullmatch(r"AuthKey_([A-Z0-9]{10})\.p8", key.name)[1]
    now = int(time.time())
    token = jwt.encode(dict(iss=str(UUID(issuer.read_text().strip())), aud="appstoreconnect-v1", iat=now, exp=now + 300),
                       key.read_bytes(), algorithm="ES256", headers={"kid": kid})
    with image.open("rb") as body:
        digest = hashlib.file_digest(body, "sha256")
        body.seek(0)
        checksum = base64.b64encode(digest.digest()).decode()
        payload = json.dumps({"submissionName": image.name, "sha256": digest.hexdigest()})
        with closing(http.client.HTTPSConnection("appstoreconnect.apple.com", timeout=30)) as apple:
            # If the reply is lost, block both upload routes until the request is reconciled.
            intent = reservation.with_name("api-pending")
            with intent.open("x") as f:
                f.write(digest.hexdigest() + "\n")
                f.flush()
                os.fsync(f.fileno())
            apple.request("POST", "/notary/v2/submissions", payload,
                          {"Content-Type": "application/json", "Authorization": "Bearer " + token})
            reply = apple.getresponse()
            check(reply.status in (200, 201), f"Notary API submission failed (HTTP {reply.status})")
            data = json.loads(reply.read(65536))["data"]
        sid = str(UUID(data["id"]))
        with reservation.open("x") as f:
            json.dump({"id": sid, "sha256": digest.hexdigest()}, f)
            f.flush()
            os.fsync(f.fileno())
        intent.unlink()
        # Confirm the local Keychain profile belongs to the same team before sending the DMG.
        info = notary("info", sid)
        check(info["id"].lower() == sid and info["name"] == image.name, "Wrong Apple submission")
        auth = data["attributes"]
        check(all(auth[field] for field in ("awsAccessKeyId", "awsSecretAccessKey", "awsSessionToken")),
              "Missing Apple upload credentials")
        config = Config(s3={"use_accelerate_endpoint": True}, ignore_configured_endpoint_urls=True,
                        retries={"total_max_attempts": 1}, read_timeout=300)
        with closing(boto3.client("s3", region_name="us-west-2", config=config,
                                  aws_access_key_id=auth["awsAccessKeyId"], aws_secret_access_key=auth["awsSecretAccessKey"],
                                  aws_session_token=auth["awsSessionToken"])) as s3:
            result = s3.put_object(Bucket=auth["bucket"], Key=auth["object"], Body=body, ChecksumSHA256=checksum)
        check(result["ResponseMetadata"]["HTTPStatusCode"] == 200 and result.get("ChecksumSHA256") == checksum,
              "Upload checksum unconfirmed. Check Apple history before retrying.")
        return sid
