import { Image, Pressable, ScrollView, StyleSheet, Text, View, ActivityIndicator } from "react-native";
import { AppModal } from "../../shared/ui/AppModal.tsx";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { colors,radii,spacing,touchTargets,typography } from "../../shared/theme/tokens.ts";
import { materialCopy as copy } from "../../shared/messages/creativeMaterials.ts";
import type { CreativeMaterialsController } from "./useCreativeMaterials.ts";

/** `composer`: small thumbnails attached above the prompt input (sent with the next message); nothing shows while empty. */
export function MaterialSelection({controller,compact=false,composer=false,readOnly=false,showCoverBadge=false}:{controller:CreativeMaterialsController;compact?:boolean;composer?:boolean;readOnly?:boolean;showCoverBadge?:boolean}){
  const c=controller,empty=!c.items.length&&!c.busy&&!c.error;
  const firstImageId=showCoverBadge?c.items.find(item=>item.contentType.startsWith("image/"))?.id:undefined;
  return <View style={composer?(empty?null:styles.composer):(empty?null:styles.root)}>
    {!c.items.length?null:<ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
      {c.items.map(item=><View key={item.id} style={composer?styles.thumb:compact?styles.small:styles.tile}>
        {item.contentType.startsWith("image/")
          ?<Image source={{uri:item.previewUrl}} accessibilityLabel={item.name} resizeMode="cover" style={styles.image}/>
          :<View style={[styles.image,styles.center,styles.videoTile]}><Text style={styles.videoText}>{item.contentType.startsWith("video/")?"视频":item.name}</Text></View>}
        {showCoverBadge&&!composer&&!compact&&item.id===firstImageId?<View pointerEvents="none" style={styles.coverBadge}><Text style={styles.coverBadgeText}>封面</Text></View>:null}
        {showCoverBadge&&!composer&&!compact&&item.contentType.startsWith("video/")?<View pointerEvents="none" style={styles.coverBadge}><Text style={styles.coverBadgeText}>视频</Text></View>:null}
        {!readOnly?<Pressable accessibilityLabel={copy.remove+" "+item.name} accessibilityRole="button" disabled={c.busy} onPress={()=>c.remove(item.id)} hitSlop={spacing.sm} style={({pressed})=>[composer?styles.thumbRemove:styles.remove,pressed&&styles.pressed]}><Text style={composer?styles.thumbRemoveText:styles.removeText}>×</Text></Pressable>:null}
      </View>)}
    </ScrollView>}
    {c.busy?<View accessibilityLiveRegion="polite" style={styles.row}><ActivityIndicator color={colors.ink}/><Text style={styles.text}>{c.progress?copy.uploading+" "+Math.round(c.progress*100)+"%":copy.loading}</Text></View>:null}
    {c.error?<View accessibilityRole="alert" style={styles.row}><Text style={[styles.text,styles.error]}>{c.error}</Text>{c.canRetry?<Pressable accessibilityRole="button" onPress={()=>void c.retry()} style={({pressed})=>[styles.button,pressed&&styles.pressed]}><Text style={styles.text}>{copy.retry}</Text></Pressable>:null}</View>:null}
    <AppModal visible={c.picker!==null} animationType="none" onRequestClose={c.closePicker}>
      <View style={styles.screen}>
        <DetailHeader backLabel={copy.close} title={c.picker==="ip"?copy.ip:copy.works} onBack={c.closePicker}/>
        <ScrollView contentContainerStyle={styles.list}>
          {!c.busy&&!c.error&&!c.choices.length?<Text style={styles.text}>{c.picker==="ip"?copy.emptyIp:copy.emptyWorks}</Text>:null}
          {c.error?<Pressable accessibilityRole="button" style={({pressed})=>[styles.button,pressed&&styles.pressed]} onPress={()=>{if(c.picker)void c.open(c.picker);}}><Text style={styles.error}>{c.error} · {copy.retry}</Text></Pressable>:null}
          {c.choices.map(item=><Pressable key={item.id} accessibilityRole="button" disabled={c.busy} onPress={()=>void c.choose(item)} style={({pressed})=>[styles.choice,pressed&&styles.pressed]}>
            <Text style={styles.label}>{item.title}</Text>{item.category?<Text style={styles.text}>{item.category}</Text>:null}<Text style={styles.text}>选择 ›</Text>
          </Pressable>)}
          {c.busy?<ActivityIndicator color={colors.ink}/>:null}
        </ScrollView>
      </View>
    </AppModal>
  </View>;
}
const styles=StyleSheet.create({
  pressed:{opacity:0.7},root:{gap:spacing.xs},composer:{gap:spacing.xs,paddingTop:spacing.xs},
  thumb:{width:56,height:56,borderRadius:radii.sm,overflow:"hidden",backgroundColor:colors.softFill},
  thumbRemove:{position:"absolute",top:spacing.xxs,right:spacing.xxs,width:22,height:22,borderRadius:11,alignItems:"center",justifyContent:"center",backgroundColor:colors.ink},
  thumbRemoveText:{...typography.small,lineHeight:16,color:colors.inverse},row:{flexDirection:"row",alignItems:"center",gap:spacing.xs + 2},tile:{width:92,height:108,borderRadius:radii.sm,overflow:"hidden",backgroundColor:colors.softFill},
  small:{width:72,height:80,borderRadius:radii.sm,overflow:"hidden",backgroundColor:colors.softFill},image:{width:"100%",height:"100%"},center:{alignItems:"center",justifyContent:"center"},
  videoTile:{backgroundColor:colors.secondaryInk},videoText:{...typography.small,color:colors.inverse,fontWeight:"700"},
  coverBadge:{position:"absolute",left:6,bottom:6,borderRadius:6,paddingHorizontal:6,paddingVertical:2,backgroundColor:"rgba(17,17,17,0.72)"},
  coverBadgeText:{...typography.caption,fontSize:10,lineHeight:14,fontWeight:"700",color:colors.inverse},
  remove:{position:"absolute",top:6,right:6,width:22,height:22,borderRadius:11,alignItems:"center",justifyContent:"center",backgroundColor:"rgba(17,17,17,0.72)",borderWidth:StyleSheet.hairlineWidth,borderColor:"rgba(255,255,255,0.25)"},
  removeText:{...typography.small,lineHeight:16,fontWeight:"700",color:colors.inverse},text:{...typography.small,color:colors.muted,flexShrink:1},label:{...typography.label,color:colors.ink,flex:1},
  error:{color:colors.rose},button:{minHeight:touchTargets.minimum,paddingHorizontal:spacing.sm,justifyContent:"center"},
  screen:{flex:1,backgroundColor:colors.surface},list:{padding:spacing.md,gap:spacing.sm},choice:{minHeight:64,padding:spacing.md,borderRadius:radii.md,backgroundColor:colors.raisedSurface,flexDirection:"row",alignItems:"center",gap:spacing.sm},
});
