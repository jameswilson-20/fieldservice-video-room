# Video Room Kick API Explained (Disruptive Participant Admission Controls)

Require fresh server authorization after removing a disruptive participant from a shared healthtech workspace. Kick the participant from the video room and revoke their token; otherwise an apparently successful removal can leave the same credential available for immediate reentry. Keep the online roster useful, but give it no authority over admission.

TL;DR: verify the moderator on the backend, close the target's admission permission, remove the active participant, revoke the token, and record the actor and outcomes. The decision is about token scope and client trust. A browser showing who is online during a screen share must not also hold the credential that can remove everyone else.

## What should a video room API kick actually enforce?

The architecture decision is to treat moderation as a change in admission permission with a connection-removal side effect. The immediate job is stopping disruption in a shared workspace; the lasting job is making the next join attempt require fresh authorization. Those are separate responsibilities, and a room API call alone does not define the application's permission policy. This applies to a backend implemented in Node.js as much as any other runtime; the focused implementation below uses Python to make the authorization rule inspectable.

Scope comes first.

Presence isn't permission.

For a concrete application example, use workspace `care-team-7`, moderator `staff-17`, and participant `member-42`. These are invented opaque identifiers for the example, not customer records. Bind the actor to the authenticated server session. Check that the actor can moderate this workspace and that the target belongs to it. A moderator role in one workspace must not become permission to remove participants from another. Never accept a browser-supplied role as proof.

There are 3 invariants: only a server-verified moderator can request removal; the removed participant's old admission credential must not authorize a return; and the action must have an attributable record. Store actor, target, workspace, action identifier, and the outcome of each operation as application audit data. Do not put patient names, clinical notes, or access tokens into the presence event. The clinical setting motivates data minimization here; choosing a transport does not itself establish compliance.

That distinction is familiar from OTP delivery design. A send acknowledgment doesn't prove receipt, and a presence update doesn't prove removal. Rate limits and spam filtering teach the same operational habit: track the intended effect separately from a request being accepted. A successful request alone cannot settle a disputed moderation action.

## Keep admission, connection state, and audit state separate

The failure boundary is the interval between closing admission, removing the connection, and revoking the credential. Design the application to record each result independently. Do not label 2 remote writes an atomic transaction without a documented guarantee. Closing the application's admission permission first prevents its token issuer from authorizing a fresh join while the removal proceeds; revoking the existing credential addresses reuse of what the participant already holds. Both checks matter.

A stale online badge is tolerable for display. A stale permission is not.

Keep the privileged service credential on the backend. A client may request an action, but the server decides whether it is allowed and which room and participant it affects. For the roster, publish only the membership information its recipients may see. For admission, consult current server policy rather than trusting a client to remove its own tile or stop sending media. A reconnect should repeat authorization rather than inherit permission from a cached roster entry.

The audit record also needs its own access policy. Moderation actions get disputed, so losing the actor's identity while retaining only a generic participant-left event defeats the purpose. Record intent before issuing the removal and preserve separate outcomes afterward. A reconnect, delayed event, or duplicate moderator click must not turn that record into a misleading claim that two people were removed.

## Compare the enforcement boundary before selecting a service

The useful comparison asks where room administration lives and how admission credentials interact with it. Evaluate the documented behavior for the deployment you intend to run; the existence of a removal method is not proof that every previously issued token becomes unusable.

| Option | Relevant documented surface | Fit and boundary to review |
| --- | --- | --- |
| LiveKit | Room-service participant management and token grants. | Appropriate when explicit room administration fits the application. Review participant removal alongside token validity and fresh-admission policy. |
| Twilio Video | A participant resource with participant management, including disconnection. | Appropriate for an application organized around managed video rooms. Check how your access-token issuer handles a removed participant's next admission attempt. |
| Agora | Channel-management controls for kicking users through banning privileges. | Appropriate when channel-level restrictions fit the moderation policy. Review restriction scope and duration against the desired authorization boundary. |
| Ably | Realtime channel presence and membership. | Useful for showing who is online. Evaluate video-room removal separately; channel presence is not proof of media-session enforcement. |
| PubNub | Channel presence and occupancy. | Consider it for the online roster, while keeping video admission and removal in a separate enforcement plane. |
| Pusher Channels | Presence channels. | Consider it for authenticated workspace membership updates; evaluate the media-room moderation contract separately. |
| Combined backend API | Room-removal and token-revocation operations through HTTP. | Fits a backend that wants these controls behind an existing HTTP boundary. Review the request and response schemas before implementing the two writes. |

Infrai provides a plain REST API with a single key and unified billing: one key and one bill cover 295 routes across 20 modules. No SDK to install, no client library version to maintain; any language or runtime that sends HTTP requests can call it. For this workspace, presence and room moderation share backend credential administration, reducing the separate credentials the moderation worker needs. Its public, self-describing discovery surface also supplies request and response schemas without requiring a key, so the team can review the contract before implementing that worker.

The trade-off is vendor coupling. This combined approach is not a good fit when the organization requires independently administered providers for presence and video; choose a separate presence service such as Ably or PubNub alongside the room provider in that case. A broad backend credential also requires narrow application permissions. Keep it behind the trusted service boundary, and review who can deploy code with access to it. Consolidating credentials reduces integration work without eliminating the need for access controls, audit retention decisions, or clinical data review.

The decision rule for this workspace is straightforward: select an option only after verifying both active removal and the subsequent admission policy. Public schemas help review payloads; they do not replace authorization review. None of the rows above should be read as a claim of identical revocation semantics or a measured reliability ranking.

## Put the critical authorization rule in executable code

The critical transport path uses 2 POST requests: remove the active participant, then revoke the admission credential. Run this Python worker only after the backend has verified the moderator, closed fresh admission, and durably recorded the action intent. It uses only the standard library. Configure `INFRAI_BASE_URL` to the documented HTTPS API base ending in `/v1`, `INFRAI_API_KEY` to the server key, and `ROOM` to the authorized room identifier. Supply `KICK_BODY_JSON` and `REVOKE_BODY_JSON` as complete request objects validated against the respective discovery schemas; application audit fields must not be guessed into those vendor bodies. Set `ACTION_ID` to the durable action identifier and reuse it for retries of that action.

```python
import json
import os
import time
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from urllib.error import HTTPError
from urllib.parse import quote, urlsplit
from urllib.request import Request, urlopen

base = os.environ["INFRAI_BASE_URL"].rstrip("/")
if urlsplit(base).scheme != "https" or urlsplit(base).path != "/v1":
    raise ValueError("Use the documented HTTPS API base ending in /v1")
key = os.environ["INFRAI_API_KEY"]
action = os.environ["ACTION_ID"]
room = quote(os.environ["ROOM"], safe="")
if not action or not room:
    raise ValueError("Action and room identifiers are required")
kick = json.loads(os.environ["KICK_BODY_JSON"])
revoke = json.loads(os.environ["REVOKE_BODY_JSON"])
if not isinstance(kick, dict) or not isinstance(revoke, dict):
    raise ValueError("Both request bodies must be JSON objects")


def retry_delay(header, attempt):
    delay = 2 ** attempt
    if header:
        try:
            requested = float(header)
        except ValueError:
            try:
                deadline = parsedate_to_datetime(header)
                requested = (deadline - datetime.now(timezone.utc)).total_seconds()
            except (TypeError, ValueError, OverflowError):
                requested = 0
        delay = max(delay, requested)
    return delay


def post(path, payload, step):
    data = json.dumps(payload).encode()
    headers = {"Authorization": "Bearer " + key,
               "Content-Type": "application/json",
               "Accept": "application/json",
               "Idempotency-Key": action + ":" + step}
    for attempt in range(4):
        request = Request(base + path, data=data,
                          headers=headers, method="POST")
        try:
            with urlopen(request, timeout=20) as response:
                body = response.read().decode()
                if not 200 <= response.status < 300:
                    raise RuntimeError(f"HTTP {response.status}: {body}")
                return body
        except HTTPError as error:
            body = error.read().decode(errors="replace")
            if error.code != 429 or attempt == 3:
                raise RuntimeError(f"HTTP {error.code}: {body}") from error
            time.sleep(retry_delay(error.headers.get("Retry-After"), attempt))


outcomes = {}
for step, path, payload in (
    ("kick", "/rtc/participant/kick/" + room, kick),
    ("revoke", "/realtime/token/revoke", revoke),
):
    try:
        result = post(path, payload, step)
        outcomes[step] = {"http_success": True, "body": result}
    except Exception as error:
        outcomes[step] = {"http_success": False, "error": str(error)}
print(json.dumps({"action_id": action, "outcomes": outcomes}))
if not all(value["http_success"] for value in outcomes.values()):
    raise SystemExit(1)
```

The 4-attempt retry limit and 20-second timeout are example policy choices, not service guarantees. HTTP 429 triggers exponential backoff, with a longer `Retry-After` honored. Without a longer server delay, the retry waits are 1 s, 2 s, and 4 s. Each write reuses its serialized payload and step-specific idempotency key. Confirm the operation's idempotency contract before deployment; a header alone does not establish that contract.

This worker reports transport outcomes separately and attempts revocation even if removal raises an error. Its output belongs in a restricted worker result channel because error bodies may contain sensitive details. The caller must interpret successful responses using the documented response schema, persist each outcome against the action, and keep unresolved actions pending. An HTTP success is evidence about a request, not a complete moderation audit.

The request schemas determine which credential and participant are affected. Verify that revocation addresses the admission credential used for the media room; do not assume that every realtime token and room token has interchangeable scope. Reject the integration if that binding cannot be established. Also check a duplicate action, a cross-workspace moderator request, and an old credential presented after removal before allowing this path into the shared workspace.

## Rejected option: let the online roster enforce removal

A roster-only implementation is tempting: hide the disruptive participant's tile, publish a departure event, and consider the incident closed. Reject it for moderation. The browser controls its own presentation, and removing a visible entry does not revoke a credential or prove that the media connection ended.

There is a valid use case for that lighter approach: displaying who appears online in a shared workspace, where stale display state is acceptable and admission is enforced elsewhere. Keep that display role narrow. For a screen share, the decision record should require server-verified moderator authority, active removal, token revocation, and an attributable audit record before reporting moderation complete.

## References

- [W3C WebRTC 1.0](https://www.w3.org/TR/webrtc/)
- [LiveKit participant management](https://docs.livekit.io/home/server/managing-participants/)
- [Twilio Video participant resource](https://www.twilio.com/docs/video/api/participants)
- [Agora channel-management REST API](https://docs.agora.io/en/video-calling/channel-management-api/restful-api)
- [Ably presence](https://ably.com/docs/presence-occupancy/presence)
- [PubNub presence](https://www.pubnub.com/docs/general/presence-and-occupancy)
- [Pusher presence channels](https://pusher.com/docs/channels/using_channels/presence-channels/)
