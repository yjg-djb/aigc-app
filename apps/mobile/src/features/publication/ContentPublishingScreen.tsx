import type { CreateOwnedDraftInput, OwnedContentKind } from "../../shared/content/ownedContentTypes.ts";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, BackHandler, ScrollView, Pressable, StyleSheet, Text, View } from "react-native";

import { useLoginRedirect } from "../../platform/navigation/LoginRedirect.tsx";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import type { LinkedProduct } from "./LinkedProductsField.tsx";
import { OwnedPublicationList } from "./OwnedPublicationList.tsx";
import { PublicationComposer } from "./PublicationComposer.tsx";
import { PublicationMutationFeedback } from "./PublicationMutationFeedback.tsx";
import { useOwnedContentMutationController } from "./useOwnedContentMutationController.ts";
import { useOwnedContentPublications, type OwnedContentReadState } from "./useOwnedContentPublications.ts";

export function ContentPublishingScreen({ onBack, onPublished, onOpenAccount }: { onBack: () => void; onPublished?: () => void; onOpenAccount?: () => void }) {
  const [records,setRecords]=useState(false);
  const notified=useRef<string|null>(null);
  const publishAfterCreate=useRef<{input:CreateOwnedDraftInput;kind:Exclude<OwnedContentKind,"design">;relatedProductIds?:readonly string[];linkedProducts?:readonly LinkedProduct[]}|null>(null);
  const [preservedLinks, setPreservedLinks] = useState<{ readonly draftId: string; readonly items: readonly LinkedProduct[] } | null>(null);
  const publications = useOwnedContentPublications();
  const requestLogin = useLoginRedirect();
  const handleSignIn = () => void (requestLogin ?? publications.session.signIn)();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const readyState = publications.state.status === "content" || publications.state.status === "empty" ? publications.state : null;
  const ready = readyState !== null;
  const items = readyState?.items ?? [];
  const nextCursor = readyState?.nextCursor ?? null;
  const capped=readyState?.capped??false;
  const selected = items.find((item) => item.id === selectedId) ?? null;
  const mutations = useOwnedContentMutationController({
    sessionBinding: publications.session.sessionBinding,
    acceptAuthority: publications.acceptAuthoritative,
    refreshAuthority: publications.retry,
  });

  useEffect(() => {
    if (!records) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setRecords(false);
      return true;
    });
    return () => sub.remove();
  }, [records]);

  useEffect(()=>{
    const f=mutations.feedback,intent=publishAfterCreate.current;
    if(f.status!=="success"||f.operation!=="content-draft-create")return;
    const draft=items.find(item=>item.id===f.publicationId);if(!draft)return;
    publishAfterCreate.current=null;
    if(intent?.linkedProducts?.length) setPreservedLinks({ draftId: draft.id, items: intent.linkedProducts });
    setSelectedId(draft.id);
    if(!intent)return;
    void mutations.publish({creationId:draft.id,expectedVersion:draft.publicationVersion,kind:intent.kind,title:intent.input.title,body:intent.input.body,relatedProductIds:intent.relatedProductIds});
  },[mutations.feedback,items,mutations]);
  useEffect(()=>{
    const f=mutations.feedback;
    if(f.status==="success"&&f.operation==="content-publication-publish"&&notified.current!==f.requestId){
      notified.current=f.requestId;setPreservedLinks(null);setSelectedId(null);setRecords(true);onPublished?.();
    }
  },[mutations.feedback,onPublished]);
  useEffect(()=>{publishAfterCreate.current=null;setPreservedLinks(null);setSelectedId(null);},[publications.session.sessionBinding]);
  const initialLinkedForSelected = selected && preservedLinks?.draftId === selected.id ? preservedLinks.items : undefined;
  const editor=<>
    <PublicationReadState state={publications.state} busy={publications.session.busy} onRetry={publications.retry} onSignIn={handleSignIn}/>
    {ready?<PublicationComposer key={`${publications.session.sessionBinding}:${selected?.id??"new"}`} selected={selected} initialLinkedProducts={initialLinkedForSelected} busy={mutations.busy} payloadLocked={mutations.payloadLocked}
      feedback={<PublicationMutationFeedback feedback={mutations.feedback} onDismiss={mutations.reset} onRetry={()=>void mutations.retry()} onSignIn={handleSignIn}/>}
      onClearSelection={()=>{setSelectedId(null);setPreservedLinks(null);mutations.reset();}}
      onOpenAccount={onOpenAccount}
      sessionBinding={publications.session.sessionBinding}
      onCreateDraft={(input,kind,relatedProductIds,linkedProducts)=>{publishAfterCreate.current=kind?{input,kind,relatedProductIds,linkedProducts}:null;void mutations.createDraft(input);}}
      onUpdateDraft={input=>void mutations.updateDraft(input)}
      onPublish={input=>void mutations.publish(input)}/>:null}
  </>;

  return (
    <View style={styles.screen}>
      <DetailHeader backLabel="返回" title={records?"发布记录":"发布作品"} onBack={()=>records?setRecords(false):onBack()}
        right={!records?<Pressable accessibilityRole="button" disabled={mutations.payloadLocked} onPress={()=>setRecords(true)} style={({pressed})=>[styles.headerAction,pressed&&styles.pressed]}><Text style={styles.headerActionText}>发布记录</Text></Pressable>:null} />
      <View style={styles.flex}>
        <View style={[styles.flex,!records&&styles.hidden]}><OwnedPublicationList
          busy={mutations.busy||publications.loadingMore}
          capped={capped}
          header={<><PublicationReadState state={publications.state} busy={publications.session.busy} onRetry={publications.retry} onSignIn={handleSignIn}/><PublicationMutationFeedback feedback={mutations.feedback} onDismiss={mutations.reset} onRetry={()=>void mutations.retry()} onSignIn={handleSignIn} onDone={mutations.feedback.status==="success"&&mutations.feedback.operation==="content-publication-publish"?onBack:undefined} doneLabel="返回首页"/></>}
          items={items}
          loadingMore={publications.loadingMore}
          maxLoaded={publications.maxLoaded}
          nextCursor={nextCursor}
          onLoadMore={publications.loadMore}
          onRestart={publications.retry}
          onSelect={(publication) => {setSelectedId(publication.id);setPreservedLinks(null);setRecords(false);mutations.reset();}}
          onWithdraw={(publication, reason) => void mutations.withdraw({ creationId: publication.id, expectedVersion: publication.publicationVersion, reason })}
          pageFailure={publications.pageFailure}
          ready={ready}
          selectedId={selectedId}
        /></View>
        {ready?<View style={[styles.flex,records&&styles.hidden]}>{editor}</View>
          :<ScrollView style={[styles.flex,records&&styles.hidden]} keyboardShouldPersistTaps="handled" contentContainerStyle={{padding:spacing.md,gap:spacing.md,flexGrow:1}}>{editor}</ScrollView>}
      </View>
    </View>
  );
}

function PublicationReadState({ state, busy, onRetry, onSignIn }: {
  readonly state: OwnedContentReadState;
  readonly busy: boolean;
  readonly onRetry: () => void;
  readonly onSignIn: () => void;
}) {
  if (state.status === "content" || state.status === "empty") return <></>;
  if (state.status === "loading") return <View accessibilityLiveRegion="polite" style={[styles.readPanel, styles.readLoading]}><ActivityIndicator accessibilityLabel="正在读取个人作品" color={colors.info} /><View style={styles.readCopy}><Text accessibilityRole="header" style={styles.readTitle}>正在读取个人作品</Text></View></View>;
  const signIn = state.status === "authentication-required";
  return (
    <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={[styles.readPanel, state.status === "offline" ? styles.readOffline : styles.readError]}>
      <Text accessibilityRole="header" style={styles.readTitle}>{signIn ? "需要安全登录" : state.status === "offline" ? "网络不可用" : "个人作品读取失败"}</Text>
      <Text style={styles.readBody}>{state.message}</Text>

      <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} onPress={signIn ? onSignIn : onRetry} style={({ pressed }) => [styles.readAction, busy && styles.disabled, pressed && !busy && styles.pressed]}><Text style={styles.readActionText}>{signIn ? "安全登录" : "重新读取"}</Text></Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  flex: { flex: 1 },
  hidden: { display:"none" },
  authorityBanner: { borderRadius: radii.lg, backgroundColor: colors.ink, padding: spacing.md },
  authorityEyebrow: { ...typography.utility, color: colors.inverseQuiet },
  authorityTitle: { ...typography.heading, color: colors.inverse, marginTop: spacing.xxs },
  authorityBody: { ...typography.small, color: colors.inverseMuted, marginTop: spacing.xs },
  readPanel: { minHeight: 112, borderRadius: radii.lg, borderWidth: StyleSheet.hairlineWidth, padding: spacing.md, gap: spacing.sm },
  readLoading: { flexDirection: "row", alignItems: "center", backgroundColor: colors.infoSoft, borderColor: colors.strongLine },
  readOffline: { backgroundColor: colors.infoSoft, borderColor: colors.info },
  readError: { backgroundColor: colors.roseSoft, borderColor: colors.rose },
  readCopy: { flex: 1, minWidth: 0 },
  readTitle: { ...typography.heading, color: colors.ink },
  readBody: { ...typography.small, color: colors.secondaryInk },
  readMeta: { ...typography.utility, color: colors.muted },
  readAction: { minHeight: 48, borderRadius: radii.md, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  readActionText: { ...typography.label, color: colors.inverse },
  // A quiet header text action (2026-10-27 D4): the black pill touched the screen edge.
  headerAction: { minHeight: touchTargets.minimum, justifyContent: "center", paddingHorizontal: spacing.sm }, headerActionText: { ...typography.label, color: colors.ink },
  disabled: { opacity: 0.38 },
  pressed: { opacity: 0.72 },
});
