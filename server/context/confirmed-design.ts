export interface ReviewedDesignSource {
  readonly generationId:string;readonly userId:string;readonly projectId:string;readonly taskId:string;readonly taskVersion:number;
  readonly briefJson:string;readonly identityJson:string;readonly assetSha256:string;readonly qualityReviewId:string;
}
export interface ReviewedDesignSourceRepository {
  registerReviewedSource(input:ReviewedDesignSource):Promise<{readonly identitySha256:string;readonly replayed:boolean}>;
}
