export function createCreationRepository({ persistRecord,readLocalDb }) {
  return{
    async listByUser(userId){return(await readLocalDb()).creations.filter(item=>item.user_id===userId);},
    save(record){return persistRecord("creation_projects","creations",record);},
  };
}
