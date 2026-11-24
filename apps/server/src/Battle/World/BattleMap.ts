import {Grid} from "./Grid.js";

export class BattleMap{
    grids: Grid[][];
    width:number;
    height:number;

    constructor(width:number=0, height:number=0) {
        this.width = width;
        this.height = height;
        this.grids = Array.from(
            { length: height },
            () => Array.from({ length: width }, () => new Grid())
        );
    }




}