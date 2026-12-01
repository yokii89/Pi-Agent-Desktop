import remarkBreaks from "remark-breaks";
import remarkCjkFriendly from "remark-cjk-friendly/parseOnly";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";

/** 共享解析规则：在语法层兼容中文标点，保留代码、转义和嵌套强调的边界。 */
export const remarkPlugins = [remarkGfm, remarkMath, remarkCjkFriendly];
/** 模块级稳定数组，避免会话软换行选项让插件身份随每次渲染变化。 */
export const remarkPluginsWithBreaks = [...remarkPlugins, remarkBreaks];
