// 单位的一种资源；键负责稳定标识，name 用于展示，description 向 Agent 说明使用规则。
export interface Resource {
  name: string;
  current: number;
  max: number;
  description?: string;
}
