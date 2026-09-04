import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { colors, radii, spacing, typography } from "../../shared/theme/tokens.ts";
import type { MobileNotificationPreferences } from "../../shared/notifications/notificationTypes.ts";
import type { useNotificationCenter } from "./useNotificationCenter.ts";

type Controller=ReturnType<typeof useNotificationCenter>;

export function NotificationPreferencesSwitches({controller}:{readonly controller:Controller}){
  const preferences=controller.preferences,busy=controller.preferenceMutation.status==="submitting",readState=controller.preferenceReadState;
  if(readState.status==="loading")return <View accessibilityLiveRegion="polite" style={styles.loading}><ActivityIndicator accessibilityLabel="正在读取通知偏好" color={colors.info}/><Text style={styles.body}>正在独立读取服务端通知偏好…</Text></View>;
  if(readState.status!=="ready"){
    const signIn=readState.status==="authentication-required";
    return <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.errorBox}><Text style={styles.error}>{readState.failure.message}</Text><Text selectable style={styles.meta}>错误代码：{readState.failure.code}{readState.failure.traceId?` · Trace ID：${readState.failure.traceId}`:""}</Text><Pressable accessibilityRole="button" accessibilityState={{disabled:controller.session.busy}} disabled={controller.session.busy} onPress={signIn?()=>void controller.session.signIn():controller.retryPreferenceRead} style={({pressed})=>[styles.retry,controller.session.busy&&styles.disabled,pressed&&!controller.session.busy&&styles.pressed]}><Text style={styles.retryText}>{signIn?"安全登录":"只重试通知偏好"}</Text></Pressable></View>;
  }
  if(!preferences)return <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.errorBox}><Text style={styles.error}>通知偏好读取完成但缺少权威数据，请单独重试。</Text><Pressable accessibilityRole="button" onPress={controller.retryPreferenceRead} style={({pressed})=>[styles.retry,pressed&&styles.pressed]}><Text style={styles.retryText}>只重试通知偏好</Text></Pressable></View>;
  const rows:[string,string,keyof Pick<MobileNotificationPreferences,"followEnabled"|"interactionEnabled"|"includeMessagePreview">][]=[
    ["关注提醒","关注关系变化与新作品提醒","followEnabled"],
    ["互动提醒","收藏、点赞和评论提醒","interactionEnabled"],
    ["显示消息预览","允许通知正文显示详细摘要","includeMessagePreview"],
  ];
  return <View style={styles.root}>
    <Text style={styles.authority}>真实服务端偏好 · 版本 {preferences.version}</Text><Text selectable style={styles.meta}>权威 Request ID：{readState.authority.requestId}{readState.authority.traceId?` · Trace ID：${readState.authority.traceId}`:""}</Text>
    {rows.map(([label,description,key])=><Pressable key={key} accessibilityHint={busy?"正在保存上一项偏好":"保存后将校验幂等回执并重读服务端状态"} accessibilityRole="switch" accessibilityState={{checked:preferences[key],busy,disabled:busy}} disabled={busy} onPress={()=>controller.updatePreferences({followEnabled:preferences.followEnabled,interactionEnabled:preferences.interactionEnabled,includeMessagePreview:preferences.includeMessagePreview,[key]:!preferences[key]})} style={({pressed})=>[styles.row,busy&&styles.disabled,pressed&&!busy&&styles.pressed]}><View style={styles.copy}><Text style={styles.label}>{label}</Text><Text style={styles.body}>{description}</Text></View><View style={[styles.track,preferences[key]&&styles.trackActive]}><View style={[styles.thumb,preferences[key]&&styles.thumbActive]}/></View></Pressable>)}
    {controller.preferenceMutation.status==="submitting"?<View accessibilityLiveRegion="polite" style={styles.feedback}><ActivityIndicator accessibilityLabel="正在保存通知偏好" color={colors.info}/><Text style={styles.body}>{controller.preferenceMutation.message}</Text></View>:null}
    {controller.preferenceMutation.status==="success"?<View accessibilityLiveRegion="polite" style={styles.feedbackColumn}><Text style={styles.success}>{controller.preferenceMutation.message}</Text>{controller.preferenceMutation.receipt?<Text selectable style={styles.meta}>服务端 Request ID：{controller.preferenceMutation.receipt.requestId}{controller.preferenceMutation.receipt.traceId?` · Trace ID：${controller.preferenceMutation.receipt.traceId}`:""}</Text>:null}</View>:null}
    {controller.preferenceMutation.status==="error"?<PreferenceMutationFailure controller={controller}/>:null}
  </View>;
}

function PreferenceMutationFailure({controller}:{readonly controller:Controller}){
  const mutation=controller.preferenceMutation;
  if(mutation.status!=="error")return null;
  const authorityFailure=mutation.authorityFailure,requiresAuthentication=mutation.failure.status==="authentication-required"||authorityFailure?.status==="authentication-required",retryable=mutation.failure.retryable||authorityFailure?.retryable;
  return <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.errorBox}><Text style={styles.error}>{mutation.failure.message}</Text><Text selectable style={styles.meta}>错误代码：{mutation.failure.code}{mutation.failure.traceId?` · Trace ID：${mutation.failure.traceId}`:""}</Text>{mutation.receipt?<Text selectable style={styles.meta}>已接纳回执 Request ID：{mutation.receipt.requestId}{mutation.receipt.traceId?` · Trace ID：${mutation.receipt.traceId}`:""}</Text>:null}{authorityFailure?<Text selectable style={styles.meta}>权威重读失败：{authorityFailure.message} · 错误代码：{authorityFailure.code}{authorityFailure.traceId?` · Trace ID：${authorityFailure.traceId}`:""}</Text>:null}{requiresAuthentication?<Pressable accessibilityRole="button" onPress={()=>void controller.session.signIn()} style={({pressed})=>[styles.retry,pressed&&styles.pressed]}><Text style={styles.retryText}>安全登录</Text></Pressable>:retryable?<Pressable accessibilityHint="复用同一偏好幂等键并重新读取服务端权威设置" accessibilityRole="button" onPress={controller.retryPreferences} style={({pressed})=>[styles.retry,pressed&&styles.pressed]}><Text style={styles.retryText}>重试同一偏好意图</Text></Pressable>:null}</View>;
}

const styles=StyleSheet.create({root:{gap:1,marginTop:spacing.sm},authority:{...typography.utility,color:colors.success,paddingVertical:spacing.xs},loading:{minHeight:64,flexDirection:"row",alignItems:"center",gap:spacing.sm},row:{minHeight:62,flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:spacing.md},copy:{flex:1,minWidth:0},label:{...typography.body,color:colors.ink,fontWeight:"700"},body:{...typography.small,color:colors.muted},track:{width:46,height:26,borderRadius:13,backgroundColor:colors.subduedFill,padding:3},trackActive:{backgroundColor:colors.ink},thumb:{width:20,height:20,borderRadius:10,backgroundColor:colors.surface},thumbActive:{transform:[{translateX:20}]},feedback:{minHeight:44,flexDirection:"row",alignItems:"center",gap:spacing.sm},feedbackColumn:{minHeight:44,justifyContent:"center",gap:spacing.xxs},success:{...typography.small,color:colors.success,paddingVertical:spacing.xs},errorBox:{backgroundColor:colors.roseSoft,borderRadius:radii.md,padding:spacing.sm,gap:spacing.xs},error:{...typography.small,color:colors.rose},meta:{...typography.utility,color:colors.muted},retry:{minHeight:44,borderRadius:radii.md,borderWidth:1,borderColor:colors.strongLine,paddingHorizontal:spacing.md,alignItems:"center",justifyContent:"center"},retryText:{...typography.label,color:colors.ink},disabled:{opacity:.45},pressed:{opacity:.68}});
