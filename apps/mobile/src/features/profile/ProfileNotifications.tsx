import { useState } from "react";
import { RowsSkeleton } from "../../shared/ui/Skeleton.tsx";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { useLoginRedirect } from "../../platform/navigation/LoginRedirect.tsx";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import type { MobileNotification } from "../../shared/notifications/notificationTypes.ts";
import type { useNotificationCenter } from "./useNotificationCenter.ts";
import { ProblemReference } from "../../shared/ui/ProblemReference.tsx";

const categories=["全部","订单","互动","创作","系统"] as const;
type Category=(typeof categories)[number];
type Controller=ReturnType<typeof useNotificationCenter>;

function category(item:MobileNotification):Exclude<Category,"全部">{
  const value=item.type.toLowerCase();
  if(value.includes("order")||value.includes("payment")||value.includes("refund"))return"订单";
  if(value.includes("follow")||value.includes("like")||value.includes("comment")||value.includes("interaction"))return"互动";
  if(value.includes("creation")||value.includes("content")||value.includes("publish")||value.includes("ai"))return"创作";
  return"系统";
}

function mutationStatus(controller:Controller,onSignIn:()=>void){
  const mutation=controller.readMutation;
  if(mutation.status==="idle")return null;
  if(mutation.status==="submitting")return <View accessibilityLiveRegion="polite" style={styles.feedback}><ActivityIndicator accessibilityLabel="正在确认通知已读状态" color={colors.info}/><Text style={styles.feedbackText}>{mutation.message}</Text></View>;
  if(mutation.status==="success")return <View accessibilityLiveRegion="polite" style={styles.feedback}><Text style={styles.success}>{mutation.message}</Text>{mutation.receipt?<></>:null}</View>;
  const authorityFailure=mutation.authorityFailure,requiresAuthentication=mutation.failure.status==="authentication-required"||authorityFailure?.status==="authentication-required",retryable=mutation.failure.retryable||authorityFailure?.retryable;
  return <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.feedback}><Text style={styles.error}>{mutation.failure.message}</Text><ProblemReference code={mutation.failure.code} traceId={mutation.failure.traceId} style={styles.meta} />{mutation.receipt?<></>:null}{authorityFailure?<><Text style={styles.meta}>状态更新失败：{authorityFailure.message}</Text><ProblemReference code={authorityFailure.code} traceId={authorityFailure.traceId} style={styles.meta} /></>:null}{requiresAuthentication?<Pressable accessibilityRole="button" onPress={onSignIn} style={({pressed})=>[styles.secondaryAction,pressed&&styles.pressed]}><Text style={styles.secondaryActionText}>重新登录</Text></Pressable>:retryable?<Pressable accessibilityHint="重试上次操作并核对消息状态" accessibilityRole="button" onPress={controller.retryRead} style={({pressed})=>[styles.secondaryAction,pressed&&styles.pressed]}><Text style={styles.secondaryActionText}>重试</Text></Pressable>:null}</View>;
}

export function ProfileNotifications({controller}:{readonly controller:Controller}){
  const requestLogin=useLoginRedirect();
  const handleSignIn=()=>void (requestLogin??controller.session.signIn)();
  const [selected,setSelected]=useState<Category>("全部"),state=controller.state;
  if(state.status==="loading")return <RowsSkeleton label="正在读取通知中心" count={4} style={{ paddingHorizontal: spacing.md }}/>;
  if(state.status==="authentication-required"||state.status==="offline"||state.status==="error"){
    const signIn=state.status==="authentication-required";
    return <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.state}><Text accessibilityRole="header" style={styles.stateTitle}>{signIn?"登录后查看通知":state.status==="offline"?"网络不可用":"通知读取失败"}</Text><Text style={styles.stateText}>{state.failure.message}</Text><ProblemReference code={state.failure.code} traceId={state.failure.traceId} style={styles.meta} /><Pressable accessibilityRole="button" accessibilityState={{disabled:controller.session.busy}} disabled={controller.session.busy} onPress={signIn?handleSignIn:controller.retry} style={({pressed})=>[styles.action,controller.session.busy&&styles.disabled,pressed&&!controller.session.busy&&styles.pressed]}><Text style={styles.actionText}>{signIn?"重新登录":"重新读取"}</Text></Pressable></View>;
  }
  const items=selected==="全部"?state.items:state.items.filter(item=>category(item)===selected);
  return <View style={styles.root}>
    {mutationStatus(controller,handleSignIn)}
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
      {categories.map(item=><Pressable key={item} accessibilityRole="tab" accessibilityState={{selected:item===selected}} onPress={()=>setSelected(item)} style={({pressed})=>[styles.filter,item===selected&&styles.filterActive,pressed&&styles.pressed]}><Text style={[styles.filterText,item===selected&&styles.filterTextActive]}>{item}{item==="全部"?` (${state.unreadCount})`:""}</Text></Pressable>)}
    </ScrollView>
    {items.length?<View style={styles.list}>{items.map(item=><View key={item.id} accessibilityLabel={`${category(item)}，${item.title}，${item.isRead?"已读":"未读"}，${new Date(item.createdAt).toLocaleString("zh-CN")}`} style={[styles.card,!item.isRead&&styles.cardUnread]}><View accessible={false} style={[styles.icon,!item.isRead&&styles.iconUnread]}><Text style={[styles.iconText,!item.isRead&&styles.iconTextUnread]}>{category(item).slice(0,1)}</Text></View><View style={styles.copy}><View style={styles.titleRow}><Text style={styles.title}>{item.title}</Text>{!item.isRead?<View accessibilityLabel="未读" style={styles.dot}/>:null}</View><Text style={styles.body}>{item.body}</Text><Text style={styles.time}>{new Date(item.createdAt).toLocaleString("zh-CN")}</Text></View></View>)}</View>:<View style={styles.filteredEmpty}><Text style={styles.stateTitle}>{state.status==="empty"?"还没有通知":`当前没有${selected}通知`}</Text></View>}
    {controller.pageFailure?<View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.pageFailure}><Text style={styles.error}>{controller.pageFailure.message}</Text><ProblemReference code={controller.pageFailure.code} traceId={controller.pageFailure.traceId} style={styles.meta} />{controller.pageFailure.retryable?<Pressable accessibilityRole="button" onPress={controller.loadMore} style={({pressed})=>[styles.secondaryAction,pressed&&styles.pressed]}><Text style={styles.secondaryActionText}>重试</Text></Pressable>:null}</View>:null}
    {state.status==="content"&&state.nextCursor?<Pressable accessibilityHint={`继续读取下一页，已显示 ${state.items.length} 条`} accessibilityRole="button" accessibilityState={{busy:controller.loadingMore,disabled:controller.loadingMore||controller.readMutation.status==="submitting"}} disabled={controller.loadingMore||controller.readMutation.status==="submitting"} onPress={controller.loadMore} style={({pressed})=>[styles.action,(controller.loadingMore||controller.readMutation.status==="submitting")&&styles.disabled,pressed&&!controller.loadingMore&&controller.readMutation.status!=="submitting"&&styles.pressed]}>{controller.loadingMore?<ActivityIndicator accessibilityLabel="正在读取更多通知" color={colors.inverse}/>:<Text style={styles.actionText}>读取更多</Text>}</Pressable>:null}
    {state.status==="content"&&state.capped?<Text accessibilityLiveRegion="polite" style={styles.cap}>已加载最近 {controller.maxLoaded} 条消息。</Text>:null}
  </View>;
}

const styles=StyleSheet.create({
  root:{gap:spacing.sm},filters:{gap:spacing.xs,paddingVertical:spacing.xxs},filter:{minHeight:touchTargets.minimum,borderRadius:radii.sm,backgroundColor:colors.surface,paddingHorizontal:spacing.md,paddingVertical:spacing.xs,alignItems:"center",justifyContent:"center"},filterActive:{backgroundColor:colors.ink},filterText:{...typography.label,color:colors.secondaryInk},filterTextActive:{color:colors.inverse},list:{gap:spacing.sm},card:{minHeight:100,borderRadius:radii.md,overflow:"hidden",flexDirection:"row",gap:spacing.sm,backgroundColor:colors.surface,padding:spacing.md,borderLeftWidth:3,borderLeftColor:"transparent"},cardUnread:{borderLeftColor:colors.ink,backgroundColor:colors.raisedSurface},icon:{width:38,height:38,borderRadius:19,backgroundColor:colors.softFill,alignItems:"center",justifyContent:"center"},iconUnread:{backgroundColor:colors.ink},iconText:{...typography.label,color:colors.secondaryInk},iconTextUnread:{color:colors.inverse},copy:{flex:1,minWidth:0},titleRow:{flexDirection:"row",alignItems:"center",gap:spacing.xs},title:{...typography.heading,color:colors.ink,flex:1},dot:{width:8,height:8,borderRadius:4,backgroundColor:colors.info},body:{...typography.body,color:colors.secondaryInk,marginTop:spacing.xs},time:{...typography.utility,color:colors.muted,marginTop:spacing.xs},state:{minHeight:180,backgroundColor:colors.surface,borderRadius:radii.lg,padding:spacing.lg,alignItems:"center",justifyContent:"center",gap:spacing.sm},stateTitle:{...typography.heading,color:colors.ink,textAlign:"center"},stateText:{...typography.small,color:colors.secondaryInk,textAlign:"center"},filteredEmpty:{minHeight:140,borderRadius:radii.lg,backgroundColor:colors.surface,padding:spacing.lg,alignItems:"center",justifyContent:"center",gap:spacing.xs},action:{minHeight:48,borderRadius:radii.md,backgroundColor:colors.ink,paddingHorizontal:spacing.md,alignItems:"center",justifyContent:"center",marginHorizontal:spacing.md},actionText:{...typography.label,color:colors.inverse},feedback:{gap:spacing.xs,paddingHorizontal:spacing.md,alignItems:"flex-start"},feedbackText:{...typography.small,color:colors.secondaryInk},success:{...typography.small,color:colors.success,paddingHorizontal:spacing.md},error:{...typography.small,color:colors.rose},meta:{...typography.utility,color:colors.muted},secondaryAction:{minHeight:44,borderRadius:radii.md,borderWidth:1,borderColor:colors.strongLine,paddingHorizontal:spacing.md,alignItems:"center",justifyContent:"center",marginTop:spacing.xs},secondaryActionText:{...typography.label,color:colors.ink},pageFailure:{marginHorizontal:spacing.md,padding:spacing.md,borderRadius:radii.md,backgroundColor:colors.roseSoft,gap:spacing.xs},cap:{...typography.small,color:colors.warning,paddingHorizontal:spacing.md,textAlign:"center"},disabled:{opacity:.38},pressed:{opacity:.68},
});
