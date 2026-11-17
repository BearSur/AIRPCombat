import type { AgentTool, AgentToolResult } from '@earendil-works/pi-agent-core';
import { readObject, jsonResult } from './toolHelpers.js';

// 留给你完成的独立工具；完成前不注册到 Agent。
export class RollDiceTool implements AgentTool {
    // 模型调用的工具名称。
    name = 'roll_dice';
    // 界面显示的工具名称。
    label = '掷骰';
    // 告诉模型工具做什么。
    description = '投掷 count 个 sides 面骰子，加上 modifier，返回每颗骰点和总和。';
    // 模型传入参数的格式；运行时仍需要你自行校验。
    parameters = {
        type: 'object', additionalProperties: false, required: ['count', 'sides'],
        properties: {
            count: { type: 'integer', minimum: 1, maximum: 100, description: '骰子个数' },
            sides: { type: 'integer', minimum: 2, maximum: 1000, description: '每颗骰子的面数' },
            modifier: { type: 'integer', minimum: -1000000, maximum: 1000000, description: '固定修正值，省略为 0' },
        },
    };

    async execute(_toolCallId: string, _params: unknown): Promise<AgentToolResult> {


        const params = readObject(_params,['count', 'sides', 'modifier'] );
        const modifier = params.modifier??0;
        //防御性检测
        if(!('count'in params)||typeof (params.count)!='number'||
            !Number.isInteger(params.count)){
            throw new Error('count必须是整数');
        }
        if(!('sides'in params)||typeof (params.sides)!='number'||
            !Number.isInteger(params.sides)){
            throw new Error('sides必须是整数');
        }
        if(typeof modifier !='number'||!Number.isInteger(modifier)){
            throw new Error('Modifier必须是整数！');
        }
        //防御性检测结束


        const rolls:number[]=[];
        let total = modifier;
        for(let i=0;i<params.count;i++){
            const roll = Math.floor(Math.random()*(params.sides))+1;
            rolls.push(roll);
            total +=roll;
        }
        return jsonResult({rolls,modifier,total});

    }
}
