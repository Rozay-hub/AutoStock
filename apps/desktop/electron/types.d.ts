declare module 'sql.js' {
  interface QueryResults {
    columns: string[]
    values: any[][]
  }

  interface ParamsObject {
    [key: string]: any
  }

  interface StatementIteratorResult {
    done: boolean
    value: Statement
  }

  interface Database {
    run(sql: string, params?: any[] | ParamsObject): Database
    exec(sql: string): QueryResults[]
    prepare(sql: string): Statement
    export(): Uint8Array
    close(): void
    getRowsModified(): number
  }

  interface Statement {
    bind(params?: any[] | ParamsObject): boolean
    step(): boolean
    getAsObject(params?: ParamsObject): any
    get(params?: any[]): any[]
    free(): boolean
    reset(): void
  }

  interface SqlJsStatic {
    Database: {
      new (): Database
      new (data: ArrayLike<number>): Database
      new (data: Buffer): Database
    }
  }

  interface InitSqlJsOptions {
    locateFile?: (file: string) => string
  }

  export default function initSqlJs(options?: InitSqlJsOptions): Promise<SqlJsStatic>
  export { Database, Statement, QueryResults }
}
