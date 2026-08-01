import { IDO_BRAND } from "../brand";

const FASHION_ASSET_ROOT = "/product-assets/fashion-collection";

export const FASHION_COLLECTION_PRODUCTS = [
  {
    id:53, title:"弧光解构短袖", type:"T恤", creator:IDO_BRAND.labStoreName, lvl:"Lv.5",
    canProduce:true, custom:96, price:"¥399", remixes:386, rating:4.9, reviews:128,
    material:"精梳棉 / 再生纤维", size:"XS-XXL", tag:"可定制",
    story:"矿物白与炭灰弧形分割构成干净的未来轮廓，可继续设计分割比例、滚边颜色、图形位置和个人编号。",
    img:`${FASHION_ASSET_ROOT}/tee-arc-white.webp`,
  },
  {
    id:54, title:"夜海模块宽肩T恤", type:"T恤", creator:IDO_BRAND.labStoreName, lvl:"Lv.5",
    canProduce:true, custom:94, price:"¥429", remixes:312, rating:4.8, reviews:96,
    material:"重磅棉 / 银色热贴条", size:"S-XXL", tag:"新品",
    story:"午夜蓝宽肩版型叠加模块化前片，可用 AI 调整衣长、层次、反光线和图形语言。",
    img:`${FASHION_ASSET_ROOT}/tee-module-navy.webp`,
  },
  {
    id:55, title:"雾紫流线长袖", type:"长袖", creator:IDO_BRAND.labStoreName, lvl:"Lv.5",
    canProduce:true, custom:95, price:"¥469", remixes:341, rating:4.9, reviews:117,
    material:"弹力针织 / 透气网眼", size:"XS-XL", tag:"可定制",
    story:"烟雾紫曲线剪裁与拇指袖口强调身体流线，可继续生成网眼比例、领型和主题配色。",
    img:`${FASHION_ASSET_ROOT}/longsleeve-lilac.webp`,
  },
  {
    id:56, title:"黑曜双层长袖", type:"长袖", creator:IDO_BRAND.labStoreName, lvl:"Lv.5",
    canProduce:true, custom:93, price:"¥499", remixes:278, rating:4.8, reviews:88,
    material:"罗纹棉 / 双层针织", size:"S-XXL", tag:"热门",
    story:"黑曜罗纹与电光蓝明线形成克制的运动未来感，可继续调整双层下摆、明线轨迹和松量。",
    img:`${FASHION_ASSET_ROOT}/longsleeve-obsidian.webp`,
  },
  {
    id:57, title:"赤陶弧线工装裤", type:"裤子", creator:IDO_BRAND.labStoreName, lvl:"Lv.5",
    canProduce:true, custom:95, price:"¥699", remixes:359, rating:4.9, reviews:121,
    material:"耐磨斜纹棉 / 功能织带", size:"XS-XL", tag:"可定制",
    story:"赤陶色宽腿轮廓以橄榄色弧形拼片组织动感，可继续设计口袋系统、裤长和收束方式。",
    img:`${FASHION_ASSET_ROOT}/trousers-terracotta.webp`,
  },
  {
    id:58, title:"霜灰可变束脚裤", type:"裤子", creator:IDO_BRAND.labStoreName, lvl:"Lv.5",
    canProduce:true, custom:94, price:"¥659", remixes:295, rating:4.8, reviews:93,
    material:"轻量机能尼龙 / 银灰织带", size:"XS-XL", tag:"新品",
    story:"霜灰宽腿裤通过脚口调节在直筒与束脚间切换，适合继续设计膝部结构、织带和反光细节。",
    img:`${FASHION_ASSET_ROOT}/trousers-frost-grey.webp`,
  },
  {
    id:59, title:"星砂不对称机能裙", type:"半身裙", creator:IDO_BRAND.labStoreName, lvl:"Lv.5",
    canProduce:true, custom:96, price:"¥729", remixes:333, rating:4.9, reviews:108,
    material:"结构斜纹布 / 反光褶片", size:"XS-L", tag:"可定制",
    story:"石墨灰包裹结构、功能口袋与反光褶片共同形成不对称节奏，可继续改变裙长、褶宽和口袋布局。",
    img:`${FASHION_ASSET_ROOT}/skirt-star-sand.webp`,
  },
  {
    id:60, title:"雾蓝雕塑褶裙", type:"半身裙", creator:IDO_BRAND.labStoreName, lvl:"Lv.5",
    canProduce:true, custom:94, price:"¥769", remixes:286, rating:4.8, reviews:87,
    material:"哑光缎 / 轻透欧根纱", size:"XS-L", tag:"精选",
    story:"冰雾蓝雕塑褶与轻透叠层形成柔和体积，可继续设计不对称落差、透明度和色彩渐变。",
    img:`${FASHION_ASSET_ROOT}/skirt-mist-blue.webp`,
  },
  {
    id:61, title:"月雾滚边睡衣套装", type:"睡衣", creator:IDO_BRAND.labStoreName, lvl:"Lv.5",
    canProduce:true, custom:93, price:"¥599", remixes:268, rating:4.9, reviews:91,
    material:"珍珠光泽缎面", size:"XS-XL", tag:"可定制",
    story:"珍珠灰长袖与长裤组成完整睡衣套装，钴蓝滚边可继续延展为名字、图案与纪念主题。",
    img:`${FASHION_ASSET_ROOT}/pajamas-moon-grey.webp`,
  },
  {
    id:62, title:"深海几何家居套装", type:"睡衣", creator:IDO_BRAND.labStoreName, lvl:"Lv.5",
    canProduce:true, custom:92, price:"¥569", remixes:241, rating:4.8, reviews:76,
    material:"高支莫代尔 / 弹力纤维", size:"S-XXL", tag:"新品",
    story:"深海蓝家居上衣与阔腿裤以弧线和非对称口袋连接，可继续设计松量、滚边和主题图案。",
    img:`${FASHION_ASSET_ROOT}/pajamas-deep-sea.webp`,
  },
  {
    id:63, title:"熔岩雪脊滑雪服", type:"滑雪服", creator:IDO_BRAND.labStoreName, lvl:"Lv.5",
    canProduce:true, custom:96, price:"¥2,399", remixes:418, rating:4.9, reviews:154,
    material:"三层防水弹力面料 / 保暖内层", size:"XS-XL", tag:"热门",
    story:"熔岩橙与石墨灰组成完整滑雪夹克和雪裤套装，可继续设计保护拼片、反光标识和队伍编号。",
    img:`${FASHION_ASSET_ROOT}/ski-lava-ridge.webp`,
  },
  {
    id:64, title:"极昼冰川滑雪服", type:"滑雪服", creator:IDO_BRAND.labStoreName, lvl:"Lv.5",
    canProduce:true, custom:96, price:"¥2,499", remixes:397, rating:4.9, reviews:147,
    material:"三层防水面料 / 轻量保暖棉", size:"XS-XL", tag:"可定制",
    story:"珍珠白、钴蓝与黑色切面构成高辨识雪场套装，可继续改变上衣比例、拼色轨迹和个性标识。",
    img:`${FASHION_ASSET_ROOT}/ski-polar-glacier.webp`,
  },
  {
    id:65, title:"折线建筑针织帽", type:"帽子", creator:IDO_BRAND.labStoreName, lvl:"Lv.5",
    canProduce:true, custom:94, price:"¥269", remixes:304, rating:4.8, reviews:102,
    material:"美丽诺羊毛 / 弹力纱", size:"均码", tag:"可定制",
    story:"炭灰针织片以折线方式构成建筑感帽型，钴蓝模块可继续替换为个人主题色与纹样。",
    img:`${FASHION_ASSET_ROOT}/hat-fold-beanie.webp`,
  },
  {
    id:66, title:"云壳廓形渔夫帽", type:"帽子", creator:IDO_BRAND.labStoreName, lvl:"Lv.5",
    canProduce:true, custom:91, price:"¥299", remixes:226, rating:4.8, reviews:71,
    material:"防泼水科技布 / 轻量衬材", size:"S/M、L/XL", tag:"新品",
    story:"云白不对称帽檐与弧形分片形成轻盈轮廓，可继续设计帽檐长度、分片和机能细节。",
    img:`${FASHION_ASSET_ROOT}/hat-cloud-bucket.webp`,
  },
  {
    id:67, title:"流光分层机能鞋", type:"鞋履", creator:IDO_BRAND.labStoreName, lvl:"Lv.5",
    canProduce:true, custom:95, price:"¥899", remixes:372, rating:4.9, reviews:136,
    material:"工程网布 / 分层缓震中底", size:"35-46", tag:"可定制",
    story:"白灰分层鞋身与钴蓝流线强调速度感，可继续设计鞋面分区、鞋带、鞋底层次与专属编号。",
    img:`${FASHION_ASSET_ROOT}/shoes-luminous-sneaker.webp`,
  },
  {
    id:68, title:"夜幕模块短靴", type:"鞋履", creator:IDO_BRAND.labStoreName, lvl:"Lv.5",
    canProduce:true, custom:93, price:"¥1,099", remixes:287, rating:4.8, reviews:89,
    material:"防水织物 / 超纤皮革 / 防滑大底", size:"35-46", tag:"精选",
    story:"黑曜模块护片、银色五金与雕塑防滑底形成城市机能短靴，可继续设计护片、拉链和大底配色。",
    img:`${FASHION_ASSET_ROOT}/shoes-night-boot.webp`,
  },
] as const;

export const FASHION_COLLECTION_SHARE_STORIES = [
  { productId:53, relatedProductIds:[53,57,65,67], id:"fashion-style-tee", title:"从一件 T 恤开始建立个人风格", desc:"弧形分割不只是配色，也可以继续发展成专属图形、滚边和编号系统。", tag:"T恤共创", likes:632, comments:84, height:304, location:"AI 服装工作室" },
  { productId:55, relatedProductIds:[55,58,66,68], id:"fashion-style-longsleeve", title:"把身体曲线变成设计语言", desc:"选择长袖模板后，AI 设计师会和你一起调整曲线、透气分区与穿着场景。", tag:"长袖设计", likes:571, comments:69, height:296, location:"数字版型室" },
  { productId:57, relatedProductIds:[57,53,65,67], id:"fashion-style-trousers", title:"赤陶与橄榄的机能穿搭", desc:"裤装、T 恤、帽子和鞋履已经组成明确搭配，可逐件替换并继续创作。", tag:"裤装搭配", likes:684, comments:91, height:312, location:"虚拟试衣间" },
  { productId:59, relatedProductIds:[59,55,66,67], id:"fashion-style-skirt", title:"不对称裙装的动态层次", desc:"从褶片宽度到口袋位置，都可以在试穿前由 AI 生成不同版本。", tag:"裙装灵感", likes:549, comments:63, height:318, location:"数字造型间" },
  { productId:61, relatedProductIds:[61,62], id:"fashion-style-sleepwear", title:"把故事留在一套睡衣上", desc:"成套模板已经包含上衣和长裤，适合将名字、日期或私密记忆转化为滚边与图案。", tag:"睡衣定制", likes:493, comments:58, height:298, location:"生活方式实验室" },
  { productId:63, relatedProductIds:[63,64,65,68], id:"fashion-style-ski", title:"高辨识度雪场穿搭胶囊", desc:"两套滑雪服与帽子、保暖短靴已建立雪场搭配关系，可直接进入虚拟试穿。", tag:"雪场穿搭", likes:826, comments:112, height:320, location:"雪场数字影棚" },
  { productId:65, relatedProductIds:[65,53,57,67], id:"fashion-style-hat", title:"一顶帽子也能成为造型中心", desc:"建筑折线可以继续生成新的编织路径、配色模块和个人识别符号。", tag:"帽饰共创", likes:438, comments:46, height:286, location:"配饰设计室" },
  { productId:67, relatedProductIds:[67,53,57,65], id:"fashion-style-shoes", title:"从鞋底流线延展整套造型", desc:"鞋面分区与钴蓝线条已关联上装、裤装和帽子，打开即可查看完整搭配。", tag:"鞋履设计", likes:719, comments:88, height:306, location:"数字鞋履工坊" },
] as const;
