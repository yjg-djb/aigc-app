import { useEffect, useState } from "react";
import { Image, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { CreateOwnedDraftInput, OwnedContentKind, OwnedContentPublication, PublishOwnedContentInput } from "../../shared/content/ownedContentTypes.ts";
import { colors,radii,spacing,touchTargets,typography } from "../../shared/theme/tokens.ts";
import { materialCopy as copy } from "../../shared/messages/creativeMaterials.ts";
import { useCreativeMaterials } from "../materials/useCreativeMaterials.ts";
import { MaterialSelection } from "../materials/MaterialSelection.tsx";
import { publicOwnedCover } from "../../shared/content/publicOwnedCover.ts";
import { LinkedProductsField, type LinkedProduct } from "./LinkedProductsField.tsx";
import { useLinkedProductDetails } from "./useLinkableProducts.ts";
type Kind=Exclude<OwnedContentKind,"design">;

export function PublicationComposer({selected,busy,payloadLocked,onClearSelection,onCreateDraft,onPublish}:{
  readonly selected:OwnedContentPublication|null;readonly busy:boolean;readonly payloadLocked:boolean;
  readonly onClearSelection:()=>void;
  readonly onCreateDraft:(input:CreateOwnedDraftInput,publishKind?:Kind,relatedProductIds?:readonly string[])=>void;
  readonly onPublish:(input:PublishOwnedContentInput)=>void;
}){
  const [title,setTitle]=useState(selected?.title??""),[body,setBody]=useState(selected?.body??"");
  const [submitted,setSubmitted]=useState(false);
  // Links the user edited; until then an existing post keeps exactly the products it already had.
  const [linked,setLinked]=useState<readonly LinkedProduct[]|null>(null);
  const existing=useLinkedProductDetails(selected?.relatedProductIds??[]);
  const shownLinks=linked??(existing??[]).map(item=>({...item,source:"existing" as const}));
  const relatedProductIds=linked?linked.map(item=>item.id):selected?[...selected.relatedProductIds]:undefined;
  const media=useCreativeMaterials(2);
  const locked=busy||payloadLocked||media.busy||selected?.moderationStatus==="hidden";
  const image=media.items.find(item=>item.contentType.startsWith("image/"));
  const video=media.items.find(item=>item.contentType.startsWith("video/"));
  const cover=image?.previewUrl??(selected?publicOwnedCover(selected):null);
  const valid=title.trim().length>0&&title.trim().length<=120;
  const hasMedia=selected?!!(selected.coverAssetRef||selected.videoAssetRef):!!media.items.length;
  const kind:Kind=video||selected?.videoAssetRef?"video":selected?.kind==="scene"?"scene":"product";
  // Grey until publishable (2026-10-27 D4); still pressable so a tap explains what is missing.
  const ready=valid&&hasMedia&&!(!selected&&video&&!image);
  const save=(publish:boolean)=>{
    setSubmitted(true);if(locked||!valid||!hasMedia||!selected&&video&&!image)return;
    const description=body.trim()||title.trim();
    if(selected)onPublish({creationId:selected.id,expectedVersion:selected.publicationVersion,kind,title,body:description,relatedProductIds});
    else onCreateDraft({title,body:description,materialIds:media.items.map(item=>item.id)},publish?kind:undefined,relatedProductIds);
  };
  const restore=media.restore, selectedCover=selected?.coverAssetRef, selectedVideo=selected?.videoAssetRef;
  useEffect(()=>{
    const ids=[selectedCover,selectedVideo].flatMap(url=>{
      const match=url?.match(/\/api\/ai\/materials\/([a-f0-9-]{36})\/public$/u);return match?[match[1]!]:[];
    });
    void restore(ids);
  },[restore,selectedCover,selectedVideo]);
  return <View style={styles.root}>
    <View style={styles.editor}>
      <View style={styles.copy}>
        <TextInput accessibilityLabel="作品标题" editable={!locked} maxLength={120} value={title} onChangeText={setTitle}
          placeholder={copy.title} placeholderTextColor={colors.quiet} style={styles.title}/>
        <TextInput accessibilityLabel="作品说明" editable={!locked} maxLength={2000} multiline value={body} onChangeText={setBody}
          placeholder={copy.body} placeholderTextColor={colors.quiet} textAlignVertical="top" style={styles.body}/>
        <Text style={styles.counter}>{body.length}/2000</Text>
      </View>
      {cover?<Image source={{uri:cover}} accessibilityLabel="作品封面" style={styles.cover}/>:null}
    </View>
    {submitted&&!valid?<Text accessibilityRole="alert" style={styles.error}>请填写作品标题</Text>:null}
    <MaterialSelection controller={media} readOnly={!!selected}/>
    {!selected?<>
      <View style={styles.sources}>
        <Pressable accessibilityRole="button" disabled={locked} onPress={()=>void media.album(false)} style={({pressed})=>[styles.source,pressed&&styles.pressed,locked&&styles.disabled]}><Text style={styles.sourceTitle}>＋ {copy.album}</Text></Pressable>
        <Pressable accessibilityRole="button" disabled={locked} onPress={()=>void media.open("works")} style={({pressed})=>[styles.source,pressed&&styles.pressed,locked&&styles.disabled]}><Text style={styles.sourceTitle}>{copy.works} ›</Text></Pressable>
      </View>
      {video?<Pressable accessibilityRole="button" disabled={locked} onPress={()=>void media.album(true)} style={({pressed})=>[styles.setting,pressed&&styles.pressed,locked&&styles.disabled]}><Text style={styles.label}>{copy.cover}</Text><Text style={styles.hint}>{image?"更换封面 ›":copy.chooseCover+" ›"}</Text></Pressable>:null}
    </>:<Pressable accessibilityRole="button" disabled={locked} onPress={onClearSelection} style={({pressed})=>[styles.setting,pressed&&styles.pressed,locked&&styles.disabled]}><Text style={styles.label}>发布其他作品</Text><Text style={styles.hint}>重新选择 ›</Text></Pressable>}
    {submitted&&video&&!image&&!selected?<Text accessibilityRole="alert" style={styles.error}>{copy.chooseCover}</Text>:null}
    {submitted&&!hasMedia?<Text accessibilityRole="alert" style={styles.error}>{copy.needMedia}</Text>:null}
    <LinkedProductsField value={shownLinks} disabled={locked||(!!selected&&existing===null&&!linked)} onChange={setLinked}/>
    <View style={styles.setting}><Text style={styles.label}>可见范围</Text><Text style={styles.hint}>公开 · 所有人可见</Text></View>
    <Text style={styles.hint}>{copy.review}</Text>
    <View style={styles.actions}>
      {!selected?<Pressable accessibilityRole="button" disabled={locked} onPress={()=>save(false)} style={({pressed})=>[styles.draft,locked&&styles.disabled,pressed&&styles.pressed]}><Text style={styles.label}>{copy.save}</Text></Pressable>:null}
      <Pressable accessibilityRole="button" disabled={locked} onPress={()=>save(true)} style={({pressed})=>[styles.publish,!ready&&styles.publishPending,locked&&styles.disabled,pressed&&styles.pressed]}>
        <Text style={styles.publishText}>{busy?"正在提交…":selected?.publicationStatus==="published"?"更新发布":copy.publish}</Text>
      </Pressable>
    </View>
  </View>;
}
const styles=StyleSheet.create({
  root:{flex:1,backgroundColor:colors.surface,padding:spacing.md,gap:spacing.md,borderRadius:radii.lg},
  editor:{flexDirection:"row",gap:spacing.sm},copy:{flex:1,minWidth:0},title:{...typography.heading,color:colors.ink,minHeight:48,paddingVertical:spacing.xs},
  body:{...typography.body,color:colors.ink,minHeight:140,paddingVertical:spacing.sm},counter:{...typography.caption,color:colors.quiet,textAlign:"right"},
  cover:{width:96,height:128,borderRadius:radii.sm},sources:{gap:spacing.xs},source:{minHeight:56,padding:spacing.sm,borderRadius:radii.md,backgroundColor:colors.raisedSurface,justifyContent:"center"},
  sourceTitle:{...typography.label,color:colors.ink},setting:{minHeight:56,flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:spacing.sm,borderTopWidth:StyleSheet.hairlineWidth,borderTopColor:colors.line},
  label:{...typography.label,color:colors.ink},hint:{...typography.small,color:colors.muted,flexShrink:1},error:{...typography.small,color:colors.rose},
  actions:{marginTop:"auto",flexDirection:"row",gap:spacing.sm,paddingTop:spacing.md},draft:{minHeight:touchTargets.minimum,paddingHorizontal:spacing.lg,justifyContent:"center",alignItems:"center",borderRadius:radii.md,backgroundColor:colors.softFill},
  publish:{flex:1,minHeight:touchTargets.minimum,justifyContent:"center",alignItems:"center",borderRadius:radii.md,backgroundColor:colors.ink},publishText:{...typography.label,color:colors.inverse},publishPending:{opacity:0.35},pressed:{opacity:0.7},disabled:{opacity:0.4},
});
