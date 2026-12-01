export const songLanguageOptions=[['zh','中文'],['ja','日语'],['en','英语'],['ko','韩语'],['fr','法语'],['de','德语'],['es','西班牙语'],['it','意大利语'],['pt','葡萄牙语'],['ru','俄语'],['ar','阿拉伯语'],['hi','印地语'],['th','泰语'],['vi','越南语'],['id','印度尼西亚语'],['mul','多语言'],['zxx','纯音乐'],['und','未识别']] as const;
export const songLanguageName=(code:string)=>songLanguageOptions.find(item=>item[0]===code)?.[1]||code;
