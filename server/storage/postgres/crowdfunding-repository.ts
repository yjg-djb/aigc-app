import {createCrowdfundingConsumerRuntime} from "./crowdfunding-consumer-runtime.ts";
import { lockCrowdfundingPurchaseProducts } from "./crowdfunding-purchase-eligibility.ts";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { DEFAULT_COMMUNITY_SETTINGS, communityError, normalizeCommunitySettings, type CommunitySettings, type CommunitySettingsRecord, type CreatorRules } from "../../context/community-settings.ts";
import { storeAccountPredicate } from "./management-store-scope.ts";
import { crowdfundingError, type AdminCampaignFilter, type CampaignCursor, type CampaignDraft, type CrowdfundingRepository, type PublicCampaignFilter, type ReservationInput } from "../../context/crowdfunding.ts";

type Row = Readonly<Record<string, unknown>>;
const campaign = (c = "campaign", s = "store") => `jsonb_build_object('id',${c}.id,'status',${c}.status,'origin',${c}.origin,'title',${c}.title,
  'description',${c}.description,'category',${c}.category,'cover_url',${c}.cover_url,'image_urls',${c}.image_urls,
  'target_quantity',${c}.target_quantity,'reserved_quantity',${c}.reserved_quantity,'price_min',${c}.price_min,'price_max',${c}.price_max,
  'currency',${c}.currency,'duration_days',${c}.duration_days,'ship_days',${c}.ship_days,'per_user_limit',${c}.per_user_limit,'options',${c}.options,
  'starts_at',${c}.starts_at,'ends_at',${c}.ends_at,'pricing_deadline',${c}.pricing_deadline,'final_price',${c}.final_price,
  'product_id',${c}.product_id,'priority_until',${c}.priority_until,'version',${c}.version,
  'store',jsonb_build_object('id',${s}.id,'name',${s}.name,'logo_url',${s}.logo_url))`;
const storeExtras = (c = "campaign") => `jsonb_build_object('review_note',${c}.review_note,'reviewed_at',${c}.reviewed_at,'created_at',${c}.created_at,
  'updated_at',${c}.updated_at,'rules',${c}.rules,
  'selection_counts',coalesce((select jsonb_agg(jsonb_build_object('selection',grouped.selection,'quantity',grouped.quantity) order by grouped.quantity desc)
    from (select reservation.selection,sum(reservation.quantity)::int quantity from public.crowdfunding_reservations reservation
      where reservation.campaign_id=${c}.id group by reservation.selection) grouped),'[]'::jsonb))`;
const openStore = "store.status='active' and store.qualification_expires_at>statement_timestamp()";

async function event(tx: QueryExecutor, id: string, actorId: string | null, role: "store" | "platform" | "system", action: string, from: string | null, to: string, note: string | null = null) {
  await tx.query(`insert into public.crowdfunding_events(campaign_id,actor_id,actor_role,action,from_status,to_status,note) values($1,$2,$3,$4,$5,$6,$7)`, [id, actorId, role, action, from, to, note]);
}
/** Lock the store's campaign for a state change; 404 when it is not theirs, 409 when the version or state moved on. */
async function lockOwned(tx: QueryExecutor, storeId: string, id: string, expectedVersion: number, states: readonly string[]) {
  const row = (await tx.query<{ status: string; version: number } & Row>(`select * from public.crowdfunding_campaigns where id=$1 and store_id=$2 for update`, [id, storeId])).rows[0];
  if (!row) throw crowdfundingError("众筹不存在", 404, "CROWDFUNDING_NOT_FOUND");
  if (row.version !== expectedVersion) throw crowdfundingError("众筹已被更新，请刷新后重试", 409, "CROWDFUNDING_VERSION_CONFLICT");
  if (!states.includes(row.status)) throw crowdfundingError("当前状态不能执行这个操作", 409, "CROWDFUNDING_STATE_INVALID");
  return row;
}
async function storeView(tx: QueryExecutor, id: string): Promise<Row> {
  return (await tx.query<{ item: Row }>(`select ${campaign()}||${storeExtras()} item from public.crowdfunding_campaigns campaign
    join public.stores store on store.id=campaign.store_id where campaign.id=$1`, [id])).rows[0]!.item;
}
/** Go live under the rules in force now; those rules stay with the campaign. */
async function goLive(tx: QueryExecutor, row: Row, settings: CommunitySettings, actorId: string, role: "store" | "platform", from: string) {
  const live = (await tx.query<{ count: number }>(`select count(*)::int count from public.crowdfunding_campaigns where store_id=$1 and status='live'`, [row.store_id])).rows[0]!.count;
  if (live >= settings.crowdfunding.maxLivePerStore) throw crowdfundingError(`店铺同时进行中的众筹最多 ${settings.crowdfunding.maxLivePerStore} 个`, 409, "CROWDFUNDING_LIVE_LIMIT");
  await tx.query(`update public.crowdfunding_campaigns set status='live',rules=$2::jsonb,starts_at=statement_timestamp(),
    ends_at=statement_timestamp()+make_interval(days=>duration_days),version=version+1,updated_at=now() where id=$1`, [row.id, JSON.stringify(settings.crowdfunding)]);
  await event(tx, String(row.id), actorId, role, "go_live", from, "live");
}
function sameDraft(row: Row, draft: CampaignDraft): boolean {
  return row.title === draft.title && row.description === draft.description && row.category === draft.category && row.cover_url === draft.cover_url
    && JSON.stringify(row.image_urls) === JSON.stringify(draft.image_urls) && row.target_quantity === draft.target_quantity
    && Number(row.price_min) === draft.price_min && Number(row.price_max) === draft.price_max && row.duration_days === draft.duration_days
    && row.ship_days === draft.ship_days && row.per_user_limit === draft.per_user_limit && JSON.stringify(row.options) === JSON.stringify(draft.options);
}

/** independentAccounts: store back-office accounts reach their store through management grants, not only as its owner. */
export function createPostgresCrowdfundingRepository(database: Database, independentAccounts = false): CrowdfundingRepository {
  return {
    async readSettings(): Promise<CommunitySettingsRecord> {
      const row = (await database.query<{ settings: unknown; version: number; updated_at: string }>(`select settings,version,updated_at::text updated_at from public.community_settings where id=1`)).rows[0];
      return row ? { settings: normalizeCommunitySettings(row.settings), version: row.version, updated_at: row.updated_at } : { settings: DEFAULT_COMMUNITY_SETTINGS, version: 0, updated_at: null };
    },
    saveSettings(actorId, settings, expectedVersion, reason) {
      return database.run(async tx => {
        await tx.query("select pg_advisory_xact_lock(hashtextextended('community-settings',0))");
        const current = (await tx.query<{ version: number }>(`select version from public.community_settings where id=1 for update`)).rows[0]?.version ?? 0;
        if (current !== expectedVersion) throw communityError("设置已被其他管理员更新，请刷新后重试", 409, "COMMUNITY_SETTINGS_VERSION_CONFLICT");
        const row = (await tx.query<{ version: number; updated_at: string }>(`insert into public.community_settings(id,settings,version,updated_by,updated_at) values(1,$1::jsonb,$2,$3,now())
          on conflict(id) do update set settings=excluded.settings,version=excluded.version,updated_by=excluded.updated_by,updated_at=excluded.updated_at
          returning version,updated_at::text updated_at`, [JSON.stringify(settings), current + 1, actorId])).rows[0]!;
        await tx.query(`insert into public.community_settings_events(version,settings,reason,actor_id) values($1,$2::jsonb,$3,$4)`, [row.version, JSON.stringify(settings), reason, actorId]);
        return { settings, version: row.version, updated_at: row.updated_at };
      });
    },
    async findOwnedStore(userId) {
      const rows = (await database.query<{ id: string; name: string }>(`select store.id,store.name from public.stores store
        where ${storeAccountPredicate(independentAccounts, "store.id", "store.owner_id", "$1::uuid")} and ${openStore} limit 2`, [userId])).rows;
      return rows.length === 1 ? rows[0]! : null;
    },
    async campaignPhotoInUse(storeId, photoPath) {
      return (await database.query<{ used: boolean }>(`select exists(select 1 from public.crowdfunding_campaigns campaign where campaign.store_id=$1::uuid
        and (right(coalesce(campaign.cover_url,''),length($2))=$2
          or exists(select 1 from jsonb_array_elements_text(campaign.image_urls) image(url) where right(image.url,length($2))=$2))) used`, [storeId, photoPath])).rows[0]?.used === true;
    },
    createDraft(storeId, draft, key) {
      return database.run(async tx => {
        const inserted = (await tx.query<{ id: string }>(`insert into public.crowdfunding_campaigns(store_id,create_key,title,description,category,cover_url,image_urls,target_quantity,
            price_min,price_max,duration_days,ship_days,per_user_limit,options,status)
          values($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12,$13,$14::jsonb,'draft') on conflict(store_id,create_key) do nothing returning id`,
        [storeId, key, draft.title, draft.description, draft.category, draft.cover_url, JSON.stringify(draft.image_urls), draft.target_quantity,
          draft.price_min, draft.price_max, draft.duration_days, draft.ship_days, draft.per_user_limit, JSON.stringify(draft.options)])).rows[0];
        if (inserted) { await event(tx, inserted.id, null, "store", "create", null, "draft"); return { item: await storeView(tx, inserted.id), replayed: false }; }
        const existing = (await tx.query<Row>(`select * from public.crowdfunding_campaigns where store_id=$1 and create_key=$2`, [storeId, key])).rows[0]!;
        if (!sameDraft(existing, draft)) throw crowdfundingError("这个请求标识已用于另一份众筹", 409, "CROWDFUNDING_KEY_REUSED");
        return { item: await storeView(tx, String(existing.id)), replayed: true };
      });
    },
    updateDraft(storeId, id, draft, expectedVersion) {
      return database.run(async tx => {
        await lockOwned(tx, storeId, id, expectedVersion, ["draft", "rejected"]);
        await tx.query(`update public.crowdfunding_campaigns set title=$2,description=$3,category=$4,cover_url=$5,image_urls=$6::jsonb,target_quantity=$7,price_min=$8,price_max=$9,
          duration_days=$10,ship_days=$11,per_user_limit=$12,options=$13::jsonb,version=version+1,updated_at=now() where id=$1`,
        [id, draft.title, draft.description, draft.category, draft.cover_url, JSON.stringify(draft.image_urls), draft.target_quantity, draft.price_min, draft.price_max,
          draft.duration_days, draft.ship_days, draft.per_user_limit, JSON.stringify(draft.options)]);
        return storeView(tx, id);
      });
    },
    submit(storeId, id, expectedVersion, settings, actorId) {
      return database.run(async tx => {
        const row = await lockOwned(tx, storeId, id, expectedVersion, ["draft", "rejected"]);
        if (settings.crowdfunding.reviewRequired) {
          await tx.query(`update public.crowdfunding_campaigns set status='reviewing',review_note=null,version=version+1,updated_at=now() where id=$1`, [id]);
          await event(tx, id, actorId, "store", "submit", row.status, "reviewing");
        } else await goLive(tx, row, settings, actorId, "store", row.status);
        return storeView(tx, id);
      });
    },
    withdraw(storeId, id, expectedVersion, actorId) {
      return database.run(async tx => {
        await lockOwned(tx, storeId, id, expectedVersion, ["reviewing"]);
        await tx.query(`update public.crowdfunding_campaigns set status='draft',version=version+1,updated_at=now() where id=$1`, [id]);
        await event(tx, id, actorId, "store", "withdraw", "reviewing", "draft");
        return storeView(tx, id);
      });
    },
    endEarly(storeId, id, expectedVersion, actorId) {
      return database.run(async tx => {
        const row = await lockOwned(tx, storeId, id, expectedVersion, ["live"]);
        const reached = Number(row.reserved_quantity) >= Number(row.target_quantity), to = reached ? "succeeded" : "cancelled";
        await tx.query(`update public.crowdfunding_campaigns set status=$2,ends_at=statement_timestamp(),
          pricing_deadline=case when $2='succeeded' then statement_timestamp()+make_interval(days=>(rules->>'pricingDays')::int) end,version=version+1,updated_at=now() where id=$1`, [id, to]);
        await event(tx, id, actorId, "store", "end_early", "live", to);
        return storeView(tx, id);
      });
    },
    price(storeId, id, productId, expectedVersion, actorId) {
      return database.run(async tx => {
        await lockCrowdfundingPurchaseProducts(tx, [productId]);
        const row = await lockOwned(tx, storeId, id, expectedVersion, ["succeeded"]);
        if (!row.pricing_deadline || Date.parse(String(row.pricing_deadline)) <= Date.now()) throw crowdfundingError("已超过定价期限", 409, "CROWDFUNDING_PRICING_EXPIRED");
        const product = (await tx.query<{ base_price: string; currency: string }>(`select product.base_price::text base_price,product.currency from public.products product
          where product.id=$1 and product.store_id=$2 and product.status='active' for share of product`, [productId, storeId])).rows[0];
        if (!product) throw crowdfundingError("请选择本店已上架的商品作为正式商品", 422, "CROWDFUNDING_PRODUCT_INVALID");
        if (product.currency !== row.currency || Number(product.base_price) > Number(row.price_max)) throw crowdfundingError(`正式商品价格不能高于预计上限 ¥${Number(row.price_max)}`, 422, "CROWDFUNDING_PRICE_ABOVE_CAP");
        await tx.query(`update public.crowdfunding_campaigns set status='priced',product_id=$2,final_price=$3::numeric,
          priority_until=statement_timestamp()+make_interval(hours=>(rules->>'priorityHours')::int),version=version+1,updated_at=now() where id=$1`, [id, productId, product.base_price]);
        await event(tx, id, actorId, "store", "price", "succeeded", "priced", `¥${Number(product.base_price)}`);
        return storeView(tx, id);
      });
    },
    async listStoreCampaigns(storeId) {
      return (await database.query<{ item: Row }>(`select ${campaign()}||${storeExtras()} item from public.crowdfunding_campaigns campaign join public.stores store on store.id=campaign.store_id
        where campaign.store_id=$1 order by campaign.created_at desc,campaign.id desc limit 100`, [storeId])).rows.map(row => row.item);
    },
    async storeCampaign(storeId, id) {
      return (await database.query<{ item: Row }>(`select ${campaign()}||${storeExtras()} item from public.crowdfunding_campaigns campaign join public.stores store on store.id=campaign.store_id
        where campaign.store_id=$1 and campaign.id=$2`, [storeId, id])).rows[0]?.item ?? null;
    },
    async listReviewQueue(filter: AdminCampaignFilter = "reviewing") {
      // Automatic checks the reviewer sees beside the human ones (store open, category accepts products, live count).
      const statusClause = filter === "reviewing"
        ? "campaign.status='reviewing'"
        : filter === "live"
          ? "campaign.status in ('live','succeeded')"
          : filter === "ended"
            ? "campaign.status in ('priced','failed','cancelled','rejected')"
            : "campaign.status<>'draft'";
      const orderClause = filter === "reviewing"
        ? "campaign.updated_at,campaign.id"
        : filter === "live"
          ? "campaign.ends_at asc nulls last,campaign.id desc"
          : "campaign.updated_at desc,campaign.id desc";
      return (await database.query<{ item: Row }>(`select ${campaign()}||${storeExtras()}||jsonb_build_object('checks',jsonb_build_object(
          'store_open',${openStore},
          'category_open',exists(select 1 from public.product_categories category where category.name=campaign.category and category.status='active' and category.allows_products),
          'store_live',(select count(*) from public.crowdfunding_campaigns other where other.store_id=campaign.store_id and other.status='live'))) item
        from public.crowdfunding_campaigns campaign join public.stores store on store.id=campaign.store_id
        where ${statusClause} order by ${orderClause} limit 100`)).rows.map(row => row.item);
    },
    review(actorId, id, action, note, expectedVersion, settings) {
      return database.run(async tx => {
        const row = (await tx.query<{ status: string; version: number; category_open?: boolean } & Row>(`select campaign.*,${openStore} store_open,exists(select 1 from public.product_categories category where category.name=campaign.category and category.status='active' and category.allows_products) category_open from public.crowdfunding_campaigns campaign
          join public.stores store on store.id=campaign.store_id where campaign.id=$1 for update of campaign`, [id])).rows[0];
        if (!row) throw crowdfundingError("众筹不存在", 404, "CROWDFUNDING_NOT_FOUND");
        if (row.version !== expectedVersion) throw crowdfundingError("众筹已被更新，请刷新后重试", 409, "CROWDFUNDING_VERSION_CONFLICT");
        if (row.status !== "reviewing") throw crowdfundingError("只能审核待审核的众筹", 409, "CROWDFUNDING_STATE_INVALID");
        if (action === "reject") {
          await tx.query(`update public.crowdfunding_campaigns set status='rejected',review_note=$2,reviewed_by=$3,reviewed_at=now(),version=version+1,updated_at=now() where id=$1`, [id, note, actorId]);
          await event(tx, id, actorId, "platform", "reject", "reviewing", "rejected", note);
        } else {
          if (row.store_open !== true) throw crowdfundingError("店铺资质已失效或已停业，不能上线", 409, "CROWDFUNDING_STORE_CLOSED");
          if (row.category_open !== true) throw crowdfundingError("该众筹所属商品分类已停用或不允许上架商品，不能上线", 409, "CROWDFUNDING_CATEGORY_CLOSED");
          const rules = settings.crowdfunding;
          const dur = Number(row.duration_days), qty = Number(row.target_quantity), minP = Number(row.price_min), maxP = Number(row.price_max);
          if (dur < rules.minDurationDays || dur > rules.maxDurationDays || qty < rules.minTargetQuantity || qty > rules.maxTargetQuantity || (minP > 0 && maxP > minP * rules.maxPriceSpread + 1e-6)) {
            throw crowdfundingError("该众筹的时长、目标件数或价格区间超出平台当前众筹规则，请驳回修改", 409, "CROWDFUNDING_RULES_VIOLATED");
          }
          await tx.query(`update public.crowdfunding_campaigns set review_note=nullif($2,''),reviewed_by=$3,reviewed_at=now() where id=$1`, [id, note, actorId]);
          await goLive(tx, row, settings, actorId, "platform", "reviewing");
        }
        return storeView(tx, id);
      });
    },
    platformCancel(actorId, id, reason, expectedVersion) {
      return database.run(async tx => {
        const row = (await tx.query<{ status: string; version: number } & Row>(
          `select * from public.crowdfunding_campaigns where id=$1 for update`,
          [id],
        )).rows[0];
        if (!row) throw crowdfundingError("众筹不存在", 404, "CROWDFUNDING_NOT_FOUND");
        if (row.version !== expectedVersion) throw crowdfundingError("众筹已被更新，请刷新后重试", 409, "CROWDFUNDING_VERSION_CONFLICT");
        if (!["live", "succeeded"].includes(row.status)) throw crowdfundingError("只能下架进行中或待定价的众筹", 409, "CROWDFUNDING_STATE_INVALID");
        await tx.query(
          `update public.crowdfunding_campaigns
           set status='cancelled',review_note=$2,reviewed_by=$3,reviewed_at=now(),
               ends_at=least(coalesce(ends_at,statement_timestamp()),statement_timestamp()),
               pricing_deadline=null,version=version+1,updated_at=now()
           where id=$1`,
          [id, reason, actorId],
        );
        await event(tx, id, actorId, "platform", "platform_cancel", row.status, "cancelled", reason);
        return storeView(tx, id);
      });
    },
    async listPublic(viewerId, filter: PublicCampaignFilter, cursor: CampaignCursor | null, limit) {
      const sort = filter === "ending" ? "campaign.ends_at" : filter === "succeeded" ? "campaign.ends_at" : "campaign.starts_at";
      const direction = filter === "ending" ? "asc" : "desc", compare = filter === "ending" ? ">" : "<";
      const status = filter === "succeeded" ? "campaign.status in ('succeeded','priced')" : "campaign.status='live' and campaign.ends_at>statement_timestamp()";
      const rows = (await database.query<{ item: Row; at: string; id: string }>(`select ${campaign()}||jsonb_build_object('viewer_reservation',
          (select jsonb_build_object('quantity',reservation.quantity,'selection',reservation.selection) from public.crowdfunding_reservations reservation
            where reservation.campaign_id=campaign.id and reservation.user_id=$1)) item,
          ${sort}::text at,campaign.id::text id
        from public.crowdfunding_campaigns campaign join public.stores store on store.id=campaign.store_id
        where ${status} and ${openStore} and ($2::timestamptz is null or (${sort},campaign.id) ${compare} ($2::timestamptz,$3::uuid))
        order by ${sort} ${direction},campaign.id ${direction} limit $4`, [viewerId, cursor?.at ?? null, cursor?.id ?? null, limit + 1])).rows;
      const page = rows.slice(0, limit), last = page.at(-1);
      return { items: page.map(row => row.item), next: rows.length > limit && last ? { at: last.at, id: last.id } : null };
    },
    async publicCampaign(viewerId, id) {
      return (await database.query<{ item: Row }>(`select ${campaign()}||jsonb_build_object('viewer_reservation',
          (select jsonb_build_object('quantity',reservation.quantity,'selection',reservation.selection) from public.crowdfunding_reservations reservation
            where reservation.campaign_id=campaign.id and reservation.user_id=$1)) item
        from public.crowdfunding_campaigns campaign join public.stores store on store.id=campaign.store_id
        where campaign.id=$2 and campaign.status in ('live','succeeded','priced','failed') and ${openStore}`, [viewerId, id])).rows[0]?.item ?? null;
    },
    reserve(userId, id, input: ReservationInput) {
      return database.run(async tx => {
        const row = (await tx.query<Row>(`select campaign.*,store.owner_id,${openStore} store_open from public.crowdfunding_campaigns campaign
          join public.stores store on store.id=campaign.store_id where campaign.id=$1 for update of campaign`, [id])).rows[0];
        if (!row || row.store_open !== true || !["live", "succeeded", "priced", "failed"].includes(String(row.status))) throw crowdfundingError("众筹不存在", 404, "CROWDFUNDING_NOT_FOUND");
        if (row.status !== "live" || Date.parse(String(row.ends_at)) <= Date.now()) throw crowdfundingError("众筹已结束，不能再预约或修改", 409, "CROWDFUNDING_ENDED");
        if (row.owner_id === userId) throw crowdfundingError("店铺不能预约自己的众筹", 403, "CROWDFUNDING_OWN_CAMPAIGN");
        const previous = (await tx.query<{ quantity: number }>(`select quantity from public.crowdfunding_reservations where campaign_id=$1 and user_id=$2 for update`, [id, userId])).rows[0]?.quantity ?? 0;
        if (input.active) {
          if (input.quantity > Number(row.per_user_limit)) throw crowdfundingError(`每人最多预约 ${row.per_user_limit} 件`, 422, "CROWDFUNDING_PER_USER_LIMIT");
          await tx.query(`insert into public.crowdfunding_reservations(campaign_id,user_id,selection,quantity) values($1,$2,$3::jsonb,$4)
            on conflict(campaign_id,user_id) do update set selection=excluded.selection,quantity=excluded.quantity,updated_at=now()`, [id, userId, JSON.stringify(input.selection), input.quantity]);
        } else await tx.query(`delete from public.crowdfunding_reservations where campaign_id=$1 and user_id=$2`, [id, userId]);
        const reserved = (await tx.query<{ reserved_quantity: number }>(`update public.crowdfunding_campaigns set reserved_quantity=reserved_quantity+$2 where id=$1 returning reserved_quantity`,
          [id, input.quantity - previous])).rows[0]!.reserved_quantity;
        return { campaign_id: id, status: "live", reserved_quantity: reserved, reservation: input.active ? { quantity: input.quantity, selection: input.selection } : null };
      });
    },
    async listReservations(userId) {
      return (await database.query<{ item: Row }>(`select ${campaign()}||jsonb_build_object('viewer_reservation',jsonb_build_object('quantity',reservation.quantity,
          'selection',reservation.selection,'updated_at',reservation.updated_at)) item
        from public.crowdfunding_reservations reservation join public.crowdfunding_campaigns campaign on campaign.id=reservation.campaign_id
        join public.stores store on store.id=campaign.store_id where reservation.user_id=$1 order by reservation.updated_at desc limit 100`, [userId])).rows.map(row => row.item);
    },
    settle(now = new Date()) {
      return database.run(async tx => {
        const at = now.toISOString();
        const ended = (await tx.query<{ id: string; status: string }>(`update public.crowdfunding_campaigns set
            status=case when reserved_quantity>=target_quantity then 'succeeded' else 'failed' end,
            pricing_deadline=case when reserved_quantity>=target_quantity then ends_at+make_interval(days=>(rules->>'pricingDays')::int) end,
            version=version+1,updated_at=now()
          where status='live' and ends_at<=$1::timestamptz returning id,status`, [at])).rows;
        const expired = (await tx.query<{ id: string }>(`update public.crowdfunding_campaigns set status='failed',version=version+1,updated_at=now()
          where status='succeeded' and pricing_deadline<=$1::timestamptz returning id`, [at])).rows;
        for (const row of ended) await event(tx, row.id, null, "system", "settle", "live", row.status);
        for (const row of expired) await event(tx, row.id, null, "system", "pricing_expired", "succeeded", "failed", "店铺未在期限内定价");
        return { succeeded: ended.filter(row => row.status === "succeeded").length, failed: ended.filter(row => row.status === "failed").length + expired.length };
      });
    },
    async creatorQualified(userId, rules: CreatorRules) {
      const row = (await database.query<{ qualified: boolean }>(`select
          (select count(*) from public.creation_projects creation where creation.user_id=$1 and creation.publication_status='published'
            and creation.moderation_status='active' and creation.visibility='public' and creation.published_at is not null)>=$2
          and coalesce((select profile.created_at<=statement_timestamp()-make_interval(days=>$3) from public.profiles profile where profile.id=$1),false)
          and not exists(select 1 from public.content_moderation_events moderation
            left join public.creation_projects work on moderation.resource_type='creation' and work.id=moderation.resource_id
            left join public.content_comments comment on moderation.resource_type='comment' and comment.id=moderation.resource_id
            where (work.user_id=$1 or comment.user_id=$1) and moderation.to_status='hidden'
              and moderation.created_at>statement_timestamp()-make_interval(days=>$4)) qualified`,
      [userId, rules.minPublicWorks, rules.minAccountDays, rules.violationLookbackDays])).rows[0];
      return row?.qualified === true;
    },
    ...(process.env.WEB_CONSUMER_IDENTITY_SYNC === "restricted-v1" ? createCrowdfundingConsumerRuntime(database) : {}),
  };
}
