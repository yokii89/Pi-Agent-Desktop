/** 非 DOM 链接提供地址、视口锚点和关闭浮层后恢复焦点的入口。 */
export interface LinkTarget {
  url: string;
  getRect(): Pick<DOMRect, "left" | "top" | "bottom" | "width">;
  focus(): void;
}

/** 通知共享链接工具条打开目标；null 表示来源已滚动或失效，需要收起。 */
export interface LinkSource {
  subscribe(listener: (target: LinkTarget | null) => void): () => void;
}
