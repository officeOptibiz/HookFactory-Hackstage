/**
 * Buffer publishing API (GraphQL at api.buffer.com, uploads at uploads.buffer.com).
 * Server only: the API key never reaches the browser.
 * Docs: https://developers.buffer.com (Posts & Scheduling, Hosting Media).
 */
import { HttpError } from "./http";

const API = "https://api.buffer.com";
const UPLOADS = "https://uploads.buffer.com";

export const bufferEnv = {
  key: process.env.BUFFER_API_KEY ?? "",
  org: process.env.BUFFER_ORGANIZATION_ID ?? "",
};
export const bufferConfigured = () => Boolean(bufferEnv.key);

export type BufferChannel = {
  id: string; name: string; service: string; type: string; avatar: string;
  isDisconnected: boolean; hasActiveMemberDevice: boolean; defaultToReminders: boolean;
};
export type BufferPostStatus = "draft" | "error" | "needs_approval" | "scheduled" | "sending" | "sent";
export type BufferPost = {
  id: string; text: string; status: BufferPostStatus; dueAt: string | null; sentAt: string | null;
  channelId: string; channelService: string; externalLink: string | null; error: string | null; thumbnail: string | null;
};

async function gql<T>(query: string, variables?: Record<string, unknown>): Promise<T> {
  if (!bufferEnv.key) throw new HttpError(503, "Buffer nu e configurat (BUFFER_API_KEY)");
  const res = await fetch(API, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${bufferEnv.key}` },
    body: JSON.stringify({ query, variables }),
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await res.json().catch(() => null)) as { data?: T; errors?: { message: string }[] } | null;
  if (!res.ok || !body?.data || body.errors?.length) {
    throw new HttpError(502, `Buffer: ${body?.errors?.[0]?.message ?? res.statusText}`);
  }
  return body.data;
}

/** Organization id: from env, or the account's first organization. */
async function orgId(): Promise<string> {
  if (bufferEnv.org) return bufferEnv.org;
  const d = await gql<{ account: { organizations: { id: string }[] } }>("query { account { organizations { id } } }");
  const id = d.account.organizations[0]?.id;
  if (!id) throw new HttpError(502, "Buffer: contul nu are nicio organizație");
  bufferEnv.org = id;
  return id;
}

export async function listChannels(): Promise<BufferChannel[]> {
  const d = await gql<{ channels: (Omit<BufferChannel, "defaultToReminders"> & { metadata?: { defaultToReminders?: boolean } | null })[] }>(
    `query Channels($org: OrganizationId!) {
      channels(input: { organizationId: $org }) {
        id name service type avatar isDisconnected hasActiveMemberDevice
        metadata {
          ... on TiktokMetadata { defaultToReminders }
          ... on InstagramMetadata { defaultToReminders }
          ... on YoutubeMetadata { defaultToReminders }
        }
      }
    }`,
    { org: await orgId() },
  );
  return d.channels.map(({ metadata, ...c }) => ({ ...c, defaultToReminders: Boolean(metadata?.defaultToReminders) }));
}

type PostNode = {
  id: string; text: string; status: BufferPostStatus; dueAt: string | null; sentAt: string | null;
  channelId: string; channelService: string; externalLink: string | null;
  error: { message: string } | null; assets: { thumbnail: string | null }[];
};

/** Queue + recent posts of the organization (newest 50). */
export async function listPosts(): Promise<BufferPost[]> {
  const d = await gql<{ posts: { edges: { node: PostNode }[] } }>(
    `query Posts($org: OrganizationId!) {
      posts(first: 50, input: { organizationId: $org, filter: { status: [scheduled, sending, sent, error] } }) {
        edges { node { id text status dueAt sentAt channelId channelService externalLink error { message } assets { thumbnail } } }
      }
    }`,
    { org: await orgId() },
  );
  return d.posts.edges.map(({ node: n }) => ({
    id: n.id, text: n.text, status: n.status, dueAt: n.dueAt, sentAt: n.sentAt, channelId: n.channelId,
    channelService: n.channelService, externalLink: n.externalLink, error: n.error?.message ?? null,
    thumbnail: n.assets?.[0]?.thumbnail ?? null,
  }));
}

type Asset = { id: string; status: "ready" | "processing" | "failed" };

/** Buffer downloads the file from a (signed, short-lived) URL and stores it; returns the asset id once ready. */
export async function uploadVideoFromUrl(url: string, name: string): Promise<string> {
  if (!bufferEnv.key) throw new HttpError(503, "Buffer nu e configurat (BUFFER_API_KEY)");
  const org = await orgId();
  const res = await fetch(`${UPLOADS}/uploads/url`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${bufferEnv.key}`, Prefer: "wait=55" },
    body: JSON.stringify({ url, metadata: { name, organizationId: org } }),
    signal: AbortSignal.timeout(70_000),
  });
  const text = await res.text();
  if (!res.ok) throw new HttpError(502, `Buffer upload ${res.status}: ${text.slice(0, 200)}`);
  let asset = JSON.parse(text) as Asset;
  // 202: still downloading. Poll the assets query (5 s, doubling, max ~2 min).
  let wait = 5000;
  for (let i = 0; asset.status === "processing" && i < 6; i++) {
    await new Promise((r) => setTimeout(r, wait));
    wait = Math.min(wait * 2, 30_000);
    const d = await gql<{ assets: { edges: { node: Asset }[] } }>(
      `query A($org: OrganizationId!, $ids: [AssetId!]!) { assets(input: { organizationId: $org, ids: $ids }) { edges { node { id status } } } }`,
      { org, ids: [asset.id] },
    );
    asset = d.assets.edges[0]?.node ?? { ...asset, status: "failed" };
  }
  if (asset.status !== "ready") throw new HttpError(502, `Buffer: fișierul video nu e gata (${asset.status})`);
  return asset.id;
}

export type PublishMode = "queue" | "now" | "at";
export type YoutubePrivacy = "public" | "unlisted" | "private";
/** YouTube needs a title (max 100) and a category on create; clips go out as Shorts in "Music". */
export type YoutubeOptions = { title: string; privacy: YoutubePrivacy };
/** Instagram Reels: share to the profile grid too; tags as first comment instead of in the caption. */
export type InstagramOptions = { shareToFeed: boolean; firstComment?: string | null };

/** Creates a video post on one channel. */
export async function createVideoPost(input: {
  channel: BufferChannel; text: string; assetId: string; mode: PublishMode; dueAt?: string | null; aiGenerated?: boolean;
  youtube?: YoutubeOptions; instagram?: InstagramOptions;
}): Promise<{ id: string; dueAt: string | null }> {
  const metadata =
    input.channel.service === "youtube"
      ? {
          youtube: {
            title: (input.youtube?.title || input.text.split("\n")[0] || "Clip").slice(0, 100),
            categoryId: "10",
            privacy: input.youtube?.privacy ?? "public",
            type: "short",
            madeForKids: false,
            isAiGenerated: Boolean(input.aiGenerated),
          },
        }
      : input.channel.service === "instagram"
        ? {
            // Reel, also shown in the profile grid; first comment = the tags (optional).
            instagram: {
              type: "reel",
              shouldShareToFeed: input.instagram?.shareToFeed ?? true,
              isAiGenerated: Boolean(input.aiGenerated),
              ...(input.instagram?.firstComment ? { firstComment: input.instagram.firstComment.slice(0, 2200) } : {}),
            },
          }
        : undefined;
  const mode = input.mode === "now" ? "shareNow" : input.mode === "at" ? "customScheduled" : "addToQueue";
  const schedulingType = input.channel.defaultToReminders || (input.channel.service === "instagram" && input.channel.type === "profile") ? "notification" : "automatic";
  const d = await gql<{ createPost: { post?: { id: string; dueAt: string | null }; message?: string } }>(
    `mutation Create($input: CreatePostInput!) {
      createPost(input: $input) {
        ... on PostActionSuccess { post { id dueAt } }
        ... on MutationError { message }
      }
    }`,
    {
      input: {
        channelId: input.channel.id,
        text: input.text,
        schedulingType,
        mode,
        ...(mode === "customScheduled" ? { dueAt: input.dueAt } : {}),
        aiAssisted: Boolean(input.aiGenerated),
        ...(metadata ? { metadata } : {}),
        assets: [{ video: { id: input.assetId, metadata: { thumbnailOffset: 800 } } }],
        source: "hookfactory",
      },
    },
  );
  if (!d.createPost.post) throw new HttpError(502, `Buffer: ${d.createPost.message ?? "postarea nu a fost creată"}`);
  return d.createPost.post;
}
