import type {Database,QueryExecutor} from "../../core/database.ts";
import {crowdfundingError,type CrowdfundingRepository} from "../../context/crowdfunding.ts";
import type {IdentityPrincipal} from "../../context/account.ts";

type Item=Readonly<Record<string,unknown>>;
type PublicMethods=Pick<CrowdfundingRepository,"listPublic"|"publicCampaign"|"reserve"|"listReservations"|"publicCreatorQualified">;
const withReservation=`card.item||jsonb_build_object('viewer_reservation',
  case when reservation.campaign_id is not null then jsonb_build_object('selection',reservation.selection,'quantity',reservation.quantity) end)`;
const joinReservation=`from ido_crowdfunding_consumer.cards card left join ido_crowdfunding_consumer.own_reservations reservation on reservation.campaign_id=card.id`;

export function createCrowdfundingConsumerRuntime(database:Database):PublicMethods{
  function withViewer<T>(viewer:string|null,action:(tx:QueryExecutor)=>Promise<T>,principal?:IdentityPrincipal){
    return database.run(async tx=>{
      await tx.query("select set_config('app.account_id',$1,true),set_config('app.identity_issuer',$2,true),set_config('app.identity_subject',$3,true)",
        [viewer??"",principal?.issuer??"",principal?.subject??""]);
      return action(tx);
    });
  }
  return {
    listPublic(viewer,filter,cursor,limit){
      return withViewer(viewer,async tx=>{
        const date=filter==="ending"||filter==="succeeded"?"card.ends_at":"card.starts_at";
        const direction=filter==="ending"?"asc":"desc",compare=filter==="ending"?">":"<";
        const status=filter==="succeeded"?"card.status in ('succeeded','priced')":"card.status='live' and card.ends_at>statement_timestamp()";
        const {rows}=await tx.query<{item:Item;at:string;id:string}>(`select ${withReservation} item,${date}::text at,card.id::text id
          ${joinReservation} where card.is_public and ${status} and ($1::timestamptz is null or (${date},card.id) ${compare} ($1::timestamptz,$2::uuid))
          order by ${date} ${direction},card.id ${direction} limit $3`,[cursor?.at??null,cursor?.id??null,limit+1]);
        const page=rows.slice(0,limit),last=page.at(-1);
        return {items:page.map(x=>x.item),next:rows.length>limit&&last?{at:last.at,id:last.id}:null};
      });
    },
    publicCampaign(viewer,id){
      return withViewer(viewer,async tx=>(await tx.query<{item:Item}>(`select ${withReservation} item ${joinReservation}
        where card.is_public and card.id=$1`,[id])).rows[0]?.item??null);
    },
    listReservations(viewer){
      return withViewer(viewer,async tx=>(await tx.query<{item:Item}>(`select card.item||jsonb_build_object('viewer_reservation',
        jsonb_build_object('quantity',r.quantity,'selection',r.selection,'updated_at',r.updated_at)) item from ido_crowdfunding_consumer.own_reservations r
        join ido_crowdfunding_consumer.cards card on card.id=r.campaign_id order by r.updated_at desc limit 100`)).rows.map(row=>row.item));
    },
    async reserve(viewer,id,input,principal){
      if(!principal || principal.accountId!==viewer || (principal.accountDomain??"consumer")!=="consumer")
        throw crowdfundingError("需要消费者身份",403,"ACCOUNT_CONSUMER_REQUIRED");
      try{
        return await withViewer(viewer,async tx=>(await tx.query<{item:Item}>(
          "select ido_crowdfunding_consumer.reserve($1::uuid,$2,$3,$4::jsonb) item",[id,input.active,input.quantity,JSON.stringify(input.selection)])).rows[0]!.item,principal);
      }catch(error){
        const code=error instanceof Error && "code" in error?error.code:null;
        if(code==="P4301")throw crowdfundingError("众筹不存在",404,"CROWDFUNDING_NOT_FOUND");
        if(code==="P4302")throw crowdfundingError("众筹已结束，不能再预约或修改",409,"CROWDFUNDING_ENDED");
        if(code==="P4303")throw crowdfundingError("店铺不能预约自己的众筹",403,"CROWDFUNDING_OWN_CAMPAIGN");
        if(code==="P4304")throw crowdfundingError("预约数量超过限制",422,"CROWDFUNDING_PER_USER_LIMIT");
        if(code==="P4305")throw crowdfundingError("预约规格无效",422,"CROWDFUNDING_SELECTION_INVALID");
        if(code==="P4306")throw crowdfundingError("消费者身份与账号不匹配",403,"ACCOUNT_CONSUMER_REQUIRED");
        throw error;
      }
    },
    async publicCreatorQualified(id){
      return (await database.query<{qualified:boolean}>("select ido_crowdfunding_consumer.creator_badge($1) qualified",[id])).rows[0]?.qualified===true;
    },
  };
}
