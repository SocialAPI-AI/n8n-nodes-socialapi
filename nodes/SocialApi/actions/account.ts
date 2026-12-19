import type { IDataObject, IExecuteFunctions, INodeExecutionData } from 'n8n-workflow';
import { NodeOperationError } from 'n8n-workflow';
import { apiRequest, encodePathPart } from '../transport';

export async function execute(
	this: IExecuteFunctions,
	operation: string,
	i: number,
): Promise<INodeExecutionData[]> {
	const wrap = (d: unknown): INodeExecutionData[] => this.helpers.returnJsonArray(d as IDataObject);
	switch (operation) {
		case 'getAll': {
			const brand = this.getNodeParameter('brand_id', i) as string;
			const res = await apiRequest.call(
				this,
				'GET',
				'/accounts',
				undefined,
				brand ? { brand_id: brand } : {},
			);
			return wrap(res.data ?? res);
		}
		case 'listPages': {
			const id = this.getNodeParameter('accountId', i) as string;
			const res = await apiRequest.call(this, 'GET', `/accounts/${encodePathPart(id)}/pages`);
			return wrap(res.data ?? res);
		}
		case 'getLimits': {
			const id = this.getNodeParameter('accountId', i) as string;
			return wrap(await apiRequest.call(this, 'GET', `/accounts/${encodePathPart(id)}/limits`));
		}
		case 'connect': {
			const platform = this.getNodeParameter('platform', i) as string;
			return wrap(await apiRequest.call(this, 'POST', '/accounts/connect', { platform }));
		}
		case 'exchange': {
			const body: IDataObject = {
				platform: this.getNodeParameter('platform', i),
				code: this.getNodeParameter('code', i),
				metadata: { state: this.getNodeParameter('state', i) },
			};
			return wrap(await apiRequest.call(this, 'POST', '/oauth/exchange', body));
		}
		case 'disconnect': {
			const id = this.getNodeParameter('accountId', i) as string;
			return wrap(await apiRequest.call(this, 'DELETE', `/accounts/${encodePathPart(id)}`));
		}
		default:
			throw new NodeOperationError(this.getNode(), `Unknown account operation: ${operation}`);
	}
}
