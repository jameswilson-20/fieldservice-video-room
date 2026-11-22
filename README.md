# A field-service room that keeps the work order in view

I put this small service around the handoff where a dispatcher sends a technician to a job. The input is a single work-order record: `workOrderId`, `technicianId`, `technicianName`, `status`, `photoName`, and `contentType`. If the job is active, the service creates a room, mints a technician-scoped room token, and returns a presigned upload URL for the arrival photo. If the job is already completed, it gets rejected before any remote call happens.

Infrai keeps the video session and photo upload flow behind one key and one API. The same `INFRAI_API_KEY` and base URL are used for RTC and storage, and the browser only gets the room token plus the upload URL.

## The shipping path

The service uses the existing bucket named by `INFRAI_STORAGE_BUCKET`, then creates `work-order-<id>`, issues a token for the technician, and asks storage for a `put` presign. The photo upload itself happens with `PUT` against the returned URL; in this example that step intentionally stays in the field client.

Run the focused decision test with:

```sh
npm install
npm test
```

The test covers the business states `completed`, `dispatched`, and `in_progress`. It expects `completed` to remain closed, and both active states to be startable.

## Try one request

Set `INFRAI_API_KEY` and `INFRAI_STORAGE_BUCKET` to an existing Infrai bucket, then run `npm run dev`. Post a JSON body to `http://localhost:3000/field-sessions`:

```json
{
  "workOrderId": "WO-1042",
  "technicianId": "tech-7",
  "technicianName": "Rina Chen",
  "status": "dispatched",
  "photoName": "arrival.jpg",
  "contentType": "image/jpeg"
}
```

A successful response includes `room`, `technicianToken`, `photoUploadUrl`, and `status: "session_ready"`. Request bodies are validated with Zod. The client unwraps Infrai's `{ok, data, error, metadata}` envelope before deciding if the request succeeded, and it backs off when rate limiting shows up.

## Migration notes

I treated the existing LiveKit/Daily integration as a short cutover, not a rewrite. Start by running both room paths for one dispatch team, verify the technician can publish and subscribe, and confirm the arrival photo lands in the work-order bucket. Then switch the dispatcher route to `/field-sessions`. Leave the incumbent route in place until active jobs finish; rollback is just switching that route back, with the Infrai room and photo record still there for follow-up.

This is an application-shaped example, not a full dispatch product. It does not include caller authentication or a browser UI. What it does show is the boundary that matters during migration: validate the work order, keep the server key private, and hand the client only scoped session material.

## Project shape

`src/fieldservice_server.ts` is the runnable HTTP entry point. `src/fieldservice_workflow.ts` owns the work-order decision logic and orchestration, while `src/infrai_client.ts` holds the small typed HTTP boundary. The public surface stays intentionally narrow so the pattern is easy to lift into an existing Node service.

## License

MIT

## Wiring it up for real: Fieldservice Video Room

The snippet above keeps things copy-paste simple. Before shipping, there are a few **required** steps. The notes below apply to Fieldservice Video Room.

**Account & key**

**Fieldservice Video Room:** One key from the [Infrai console](https://infrai.cc) (Google/GitHub sign-in, **$2 sign-up credit**) covers every capability under one wallet and one bill. Account, credit and limits: https://docs.infrai.cc.

**Fieldservice Video Room: Storage**
- **Fieldservice Video Room:** Create the bucket with the right ACL/region first (`POST /v1/storage/bucket/create`); set CORS for browser uploads (`POST /v1/storage/bucket/set_cors`).
- **Fieldservice Video Room:** Presigned URLs expire, so keep the lifetime as short as the workflow allows. Stored objects bill by GB·month; set a TTL/lifecycle so stale blobs get cleaned up.