declare module "evaluatex/dist/evaluatex.js" {
  type Values = Record<string, number>;
  const evaluator: {default(expression: string, constants?: Values, options?: {latex?: boolean}): (variables: Values) => number};
  export default evaluator;
}
