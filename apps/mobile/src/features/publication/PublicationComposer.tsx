import { useEffect, useState, type ReactNode } from "react";
import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { CreateOwnedDraftInput, OwnedContentKind, OwnedContentPublication, PublishOwnedContentInput, UpdateOwnedDraftInput } from "../../shared/content/ownedContentTypes.ts";
import { colors,radii,spacing,typography } from "../../shared/theme/tokens.ts";
import { materialCopy as copy } from "../../shared/messages/creativeMaterials.ts";
import { ConsumerSheet } from "../../shared/ui/ConsumerSheet.tsx";
import { OutlineIcon } from "../../shared/ui/OutlineIcon.tsx";
import { useCreativeMaterials } from "../materials/useCreativeMaterials.ts";
import { MaterialSelection } from "../materials/MaterialSelection.tsx";
import { publicOwnedCover } from "../../shared/content/publicOwnedCover.ts";
import { LinkedProductsField, type LinkedProduct } from "./LinkedProductsField.tsx";
import { useLinkedProductDetails } from "./useLinkableProducts.ts";
type Kind=Exclude<OwnedContentKind,"design">;
type Visibility="public"|"private";

export function PublicationComposer({selected,initialLinkedProducts,busy,payloadLocked,feedback,onClearSelection,onOpenAccount,sessionBinding,onCreateDraft,onUpdateDraft,onPublish}:{
  readonly selected:OwnedContentPublication|null;
  readonly initialLinkedProducts?:readonly LinkedProduct[];
  readonly busy:boolean;readonly payloadLocked:boolean;
  readonly feedback?:ReactNode;
  readonly onClearSelection:()=>void;
  readonly onOpenAccount?:()=>void;
  readonly sessionBinding?:string|null;
  readonly onCreateDraft:(input:CreateOwnedDraftInput,publishKind?:Kind,relatedProductIds?:readonly string[],linkedProducts?:readonly LinkedProduct[])=>void;
  readonly onUpdateDraft?:(input:UpdateOwnedDraftInput)=>void;
  readonly onPublish:(input:PublishOwnedContentInput)=>void;
}){
  const isPrivateDraft=selected!==null&&selected.publicationStatus==="draft"&&selected.visibility==="private";
  const [title,setTitle]=useState(selected?.title??""),[body,setBody]=useState(selected?.body??"");
  const [visibility,setVisibility]=useState<Visibility>(selected?.visibility==="private"?"private":"public");
  const [visibilityOpen,setVisibilityOpen]=useState(false);
  const [confirmPublicOpen,setConfirmPublicOpen]=useState(false);
  const [submitted,setSubmitted]=useState(false);
  // Links the user edited; until then an existing post keeps exactly the products it already had.
  const [linked,setLinked]=useState<readonly LinkedProduct[]|null>(initialLinkedProducts?.length ? initialLinkedProducts : null);
  const existing=useLinkedProductDetails(selected?.relatedProductIds??[]);
  const shownLinks=linked??(existing??[]).map(item=>({...item,source:"existing" as const}));
  const relatedProductIds=linked?linked.map(item=>item.id):selected?[...selected.relatedProductIds]:undefined;
  const media=useCreativeMaterials(2);
  const locked=busy||payloadLocked||media.busy||selected?.moderationStatus==="hidden";
  const image=media.items.find(item=>item.contentType.startsWith("image/"));
  const video=media.items.find(item=>item.contentType.startsWith("video/"));
  const fallbackCover=selected&&!media.items.length?publicOwnedCover(selected):null;
  const trimmedTitle=title.trim(), trimmedBody=body.trim();
  const valid=trimmedTitle.length<=120&&(trimmedTitle.length>0||trimmedBody.length>0);
  const hasMedia=selected?!!(selected.coverAssetRef||selected.videoAssetRef):!!media.items.length;
  const kind:Kind=video||selected?.videoAssetRef?"video":selected?.kind==="scene"?"scene":"product";
  const canEditVisibility=!selected||isPrivateDraft;
  const privateOnly=canEditVisibility&&visibility==="private";
  const turningPrivateDraftPublic=isPrivateDraft&&visibility==="public";
  // Grey until publishable (2026-10-27 D4); still pressable so a tap explains what is missing.
  const ready=valid&&hasMedia&&(privateOnly||!(!selected&&video&&!image));
  const submitPublishSelected=()=>{
    if(!selected)return;
    const description=trimmedBody||trimmedTitle;
    onPublish({creationId:selected.id,expectedVersion:selected.publicationVersion,kind,title:trimmedTitle,body:description,relatedProductIds});
  };
  const save=(publish:boolean)=>{
    const publishPublic=publish&&!privateOnly;
    setSubmitted(true);if(locked||!valid||!hasMedia||(publishPublic&&!selected&&video&&!image))return;
    const description=trimmedBody||trimmedTitle;
    if(selected){
      if(isPrivateDraft&&!publishPublic){
        onUpdateDraft?.({creationId:selected.id,expectedVersion:selected.publicationVersion,title:trimmedTitle,body:description,relatedProductIds});
        return;
      }
      if(turningPrivateDraftPublic){
        setConfirmPublicOpen(true);
        return;
      }
      submitPublishSelected();
    } else {
      onCreateDraft({title:trimmedTitle,body:description,materialIds:media.items.map(item=>item.id)},publishPublic?kind:undefined,relatedProductIds,shownLinks);
    }
  };
  const restore=media.restore, selectedCover=selected?.coverAssetRef, selectedVideo=selected?.videoAssetRef;
  useEffect(()=>{
    const ids=[selectedCover,selectedVideo].flatMap(url=>{
      const match=url?.match(/\/api\/ai\/materials\/([a-f0-9-]{36})\/public$/u);return match?[match[1]!]:[];
    });
    void restore(ids);
  },[restore,selectedCover,selectedVideo]);
  const visibilityLabel=visibility==="private"?"仅自己可见":"公开 · 所有人可见";
  const primaryLabel=busy?"正在提交…":selected?.publicationStatus==="published"?"更新发布":privateOnly?(isPrivateDraft?"保存私密草稿":"私密保存"):turningPrivateDraftPublic?"转公开并发布":copy.publish;
  return <View style={styles.screen}>
    <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
      {feedback}
      <View style={styles.composerCard}>
        <View style={styles.titleWrap}>
          <TextInput accessibilityLabel="作品标题" editable={!locked} maxLength={120} value={title} onChangeText={setTitle}
            placeholder={copy.title} placeholderTextColor={colors.quiet} style={styles.title}/>
        </View>
        {submitted&&!valid?<Text accessibilityRole="alert" style={styles.error}>请填写作品说明或标题</Text>:null}
        <View style={styles.bodyWrap}>
          <TextInput accessibilityLabel="作品说明" editable={!locked} maxLength={2000} multiline value={body} onChangeText={setBody}
            placeholder={copy.body} placeholderTextColor={colors.quiet} textAlignVertical="top" style={styles.body}/>
          <Text style={styles.counter}>{body.length}/2000</Text>
        </View>
        <View style={styles.mediaTray}>
          {media.items.length||media.busy||media.error||fallbackCover?<View style={styles.mediaSection}>
            <MaterialSelection controller={media} readOnly={!!selected} showCoverBadge/>
            {fallbackCover?<View style={styles.fallbackTile}><Image source={{uri:fallbackCover}} accessibilityLabel="作品封面" resizeMode="cover" style={styles.fallbackImage}/><View pointerEvents="none" style={styles.fallbackBadge}><Text style={styles.fallbackBadgeText}>封面</Text></View></View>:null}
          </View>:<MaterialSelection controller={media} readOnly={!!selected} showCoverBadge/>}
          {!selected?<>
            <View style={styles.sources}>
              <Pressable accessibilityRole="button" disabled={locked} onPress={()=>void media.album(false)} style={({pressed})=>[styles.sourceTile,styles.sourceTileDashed,pressed&&styles.pressed,locked&&styles.disabled]}>
                <OutlineIcon name="image" size={24} color={colors.secondaryInk}/>
                <Text numberOfLines={1} style={styles.sourceTitle}>{copy.album}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" disabled={locked} onPress={()=>void media.open("works")} style={({pressed})=>[styles.sourceTile,pressed&&styles.pressed,locked&&styles.disabled]}>
                <OutlineIcon name="wand" size={24} color={colors.ink}/>
                <Text numberOfLines={1} style={styles.sourceTitle}>{copy.works}</Text>
              </Pressable>
            </View>
            {video?<Pressable accessibilityRole="button" disabled={locked} onPress={()=>void media.album(true)} style={({pressed})=>[styles.setting,pressed&&styles.pressed,locked&&styles.disabled]}><Text style={styles.label}>{copy.cover}</Text><Text style={styles.hint}>{image?"更换封面 ›":copy.chooseCover+" ›"}</Text></Pressable>:null}
          </>:<Pressable accessibilityRole="button" disabled={locked} onPress={onClearSelection} style={({pressed})=>[styles.setting,pressed&&styles.pressed,locked&&styles.disabled]}><Text style={styles.label}>发布其他作品</Text><Text style={styles.hint}>重新选择 ›</Text></Pressable>}
          {submitted&&video&&!image&&!selected&&!privateOnly?<Text accessibilityRole="alert" style={styles.error}>{copy.chooseCover}</Text>:null}
          {submitted&&!hasMedia?<Text accessibilityRole="alert" style={styles.error}>{copy.needMedia}</Text>:null}
        </View>
      </View>
      <View style={styles.optionsCard}>
        <LinkedProductsField topBorder={false} value={shownLinks} disabled={locked||(!!selected&&existing===null&&!linked)} onChange={setLinked} onOpenAccount={onOpenAccount} sessionBinding={sessionBinding}/>
        {canEditVisibility?<Pressable accessibilityRole="button" accessibilityLabel={`可见范围，${visibilityLabel}`} disabled={locked} onPress={()=>setVisibilityOpen(true)} style={({pressed})=>[styles.setting,pressed&&styles.pressed,locked&&styles.disabled]}>
          <Text style={styles.label}>可见范围</Text>
          <Text style={styles.hint}>{visibilityLabel} ›</Text>
        </Pressable>:<View style={styles.setting}><Text style={styles.label}>可见范围</Text><Text style={styles.hint}>{visibilityLabel}</Text></View>}
      </View>
    </ScrollView>
    <View style={styles.footer}>
      {(!selected||isPrivateDraft)&&!privateOnly?<Pressable accessibilityRole="button" disabled={locked} onPress={()=>save(false)} style={({pressed})=>[styles.draft,locked&&styles.disabled,pressed&&styles.pressed]}><Text style={styles.label}>{isPrivateDraft?"保存私密草稿":copy.save}</Text></Pressable>:null}
      <Pressable accessibilityRole="button" disabled={locked} onPress={()=>save(true)} style={({pressed})=>[styles.publish,!ready&&styles.publishPending,locked&&styles.disabled,pressed&&styles.pressed]}>
        <Text style={styles.publishText}>{primaryLabel}</Text>
      </Pressable>
    </View>
    <ConsumerSheet fit title="选择可见范围" visible={visibilityOpen} onClose={()=>setVisibilityOpen(false)}>
      <View style={styles.visSheet}>
        {([
          { value: "public" as const, label: "公开 · 所有人可见", icon: "eye" as const },
          { value: "private" as const, label: "仅自己可见", icon: "shield" as const },
        ]).map(option=>{
          const active=visibility===option.value;
          return <Pressable key={option.value} accessibilityRole="radio" accessibilityState={{ checked: active }} onPress={()=>{setVisibility(option.value);setVisibilityOpen(false);}}
            style={({pressed})=>[styles.visOption,active&&styles.visOptionActive,pressed&&styles.pressed]}>
            <View style={[styles.visIcon,active&&styles.visIconActive]}><OutlineIcon name={option.icon} size={18} color={active?colors.inverse:colors.ink}/></View>
            <Text style={styles.visLabel}>{option.label}</Text>
            <View style={[styles.visRadio,active&&styles.visRadioActive]}>{active?<Text style={styles.visCheck}>✓</Text>:null}</View>
          </Pressable>;
        })}
      </View>
    </ConsumerSheet>
    <ConsumerSheet fit title="确认转为公开作品" visible={confirmPublicOpen} onClose={()=>setConfirmPublicOpen(false)}>
      <View style={styles.visSheet}>
        <Text style={styles.confirmCopy}>该草稿当前仅自己可见。确认公开后将进入发布或平台审核流程，审核通过后所有用户均可浏览。</Text>
        <View style={styles.confirmActions}>
          <Pressable accessibilityRole="button" onPress={()=>setConfirmPublicOpen(false)} style={({pressed})=>[styles.draft,pressed&&styles.pressed]}>
            <Text style={styles.label}>暂不公开</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={()=>{setConfirmPublicOpen(false);submitPublishSelected();}} style={({pressed})=>[styles.publish,pressed&&styles.pressed]}>
            <Text style={styles.publishText}>确认公开并发布</Text>
          </Pressable>
        </View>
      </View>
    </ConsumerSheet>
  </View>;
}
const styles=StyleSheet.create({
  screen:{flex:1,minHeight:0},
  scroll:{flex:1,minHeight:0},
  scrollContent:{padding:spacing.md,gap:spacing.sm + 2,flexGrow:1},
  composerCard:{flexGrow:1,backgroundColor:colors.surface,paddingHorizontal:spacing.md,paddingTop:spacing.xs,paddingBottom:spacing.md,borderRadius:radii.lg,borderWidth:StyleSheet.hairlineWidth,borderColor:colors.line},
  optionsCard:{backgroundColor:colors.surface,paddingHorizontal:spacing.md,borderRadius:radii.lg,borderWidth:StyleSheet.hairlineWidth,borderColor:colors.line},
  titleWrap:{borderBottomWidth:StyleSheet.hairlineWidth,borderBottomColor:colors.line},
  title:{...typography.heading,color:colors.ink,minHeight:50,paddingVertical:spacing.sm},
  bodyWrap:{flex:1,minHeight:156,paddingTop:spacing.sm,paddingBottom:spacing.xs,justifyContent:"space-between"},
  body:{...typography.body,color:colors.ink,flex:1,minHeight:124,paddingVertical:spacing.xxs,lineHeight:23},
  counter:{...typography.caption,color:colors.quiet,textAlign:"right",marginTop:spacing.xs},
  mediaTray:{borderTopWidth:StyleSheet.hairlineWidth,borderTopColor:colors.line,paddingTop:spacing.sm + 2},
  mediaSection:{paddingBottom:spacing.sm},
  fallbackTile:{width:92,height:108,borderRadius:radii.sm,overflow:"hidden",backgroundColor:colors.softFill},
  fallbackImage:{width:"100%",height:"100%"},
  fallbackBadge:{position:"absolute",left:6,bottom:6,borderRadius:6,paddingHorizontal:6,paddingVertical:2,backgroundColor:"rgba(17,17,17,0.72)"},
  fallbackBadgeText:{...typography.caption,fontSize:10,lineHeight:14,fontWeight:"700",color:colors.inverse},
  sources:{flexDirection:"row",gap:spacing.sm},
  sourceTile:{flex:1,minWidth:0,minHeight:108,paddingHorizontal:spacing.sm,paddingVertical:spacing.md,borderRadius:radii.sm,backgroundColor:colors.raisedSurface,borderWidth:StyleSheet.hairlineWidth,borderColor:colors.line,alignItems:"center",justifyContent:"center",gap:spacing.xs + 2},
  sourceTileDashed:{borderWidth:1,borderStyle:"dashed",borderColor:colors.strongLine,backgroundColor:colors.canvas},
  sourceTitle:{...typography.small,fontWeight:"700",color:colors.ink,flexShrink:1},
  setting:{minHeight:54,flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:spacing.sm,borderTopWidth:StyleSheet.hairlineWidth,borderTopColor:colors.line},
  label:{...typography.label,color:colors.ink},hint:{...typography.small,color:colors.muted,flexShrink:1},error:{...typography.small,color:colors.rose,marginTop:spacing.xs},
  footer:{flexDirection:"row",gap:spacing.sm,paddingHorizontal:spacing.md,paddingTop:spacing.sm,paddingBottom:spacing.md,backgroundColor:colors.surface,borderTopWidth:StyleSheet.hairlineWidth,borderTopColor:colors.line},
  draft:{minWidth:104,minHeight:48,paddingHorizontal:spacing.md,justifyContent:"center",alignItems:"center",borderRadius:radii.sm,backgroundColor:colors.raisedSurface,borderWidth:StyleSheet.hairlineWidth,borderColor:colors.line},
  publish:{flex:1,minHeight:48,justifyContent:"center",alignItems:"center",borderRadius:radii.sm,backgroundColor:colors.ink},
  publishText:{...typography.label,color:colors.inverse,fontWeight:"800"},publishPending:{opacity:0.35},pressed:{opacity:0.7},disabled:{opacity:0.4},
  visSheet:{paddingHorizontal:spacing.md,paddingTop:spacing.xs,paddingBottom:spacing.lg,gap:spacing.sm},
  visOption:{minHeight:58,paddingHorizontal:spacing.md,paddingVertical:spacing.sm,borderRadius:radii.md,backgroundColor:colors.raisedSurface,borderWidth:StyleSheet.hairlineWidth,borderColor:colors.line,flexDirection:"row",alignItems:"center",gap:spacing.sm},
  visOptionActive:{backgroundColor:colors.surface,borderWidth:1.5,borderColor:colors.ink},
  visIcon:{width:36,height:36,borderRadius:radii.xs + 2,backgroundColor:colors.softFill,alignItems:"center",justifyContent:"center"},
  visIconActive:{backgroundColor:colors.ink},
  visLabel:{...typography.body,fontWeight:"700",color:colors.ink,flex:1},
  visRadio:{width:22,height:22,borderRadius:11,borderWidth:1.5,borderColor:colors.strongLine,alignItems:"center",justifyContent:"center"},
  visRadioActive:{backgroundColor:colors.ink,borderColor:colors.ink},
  visCheck:{...typography.caption,fontWeight:"800",color:colors.inverse},
  confirmCopy:{...typography.body,color:colors.secondaryInk,lineHeight:22},
  confirmActions:{flexDirection:"row",gap:spacing.sm,marginTop:spacing.xs},
});
