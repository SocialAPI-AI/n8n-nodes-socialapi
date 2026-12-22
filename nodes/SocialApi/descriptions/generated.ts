import type { INodeProperties, INodePropertyOptions } from 'n8n-workflow';
import { generatedProperties, newResources, operationOptions } from '../generated';

/** Add the generated operations and fields to the hand-written ones. */
export function withGenerated(fields: INodeProperties[]): INodeProperties[] {
	const merge = (field: INodeProperties, more: INodePropertyOptions[] = []): INodeProperties => ({
		...field,
		options: [...((field.options as INodePropertyOptions[]) ?? []), ...more].sort((a, b) =>
			a.name.localeCompare(b.name, 'en'),
		),
	});
	return [
		...fields.map((field) => {
			if (field.name === 'resource') return merge(field, newResources);
			if (field.name !== 'operation') return field;
			const resource = field.displayOptions?.show?.resource?.[0] as string;
			return merge(field, operationOptions[resource]);
		}),
		...newResources.map(({ value }) => ({
			displayName: 'Operation',
			name: 'operation',
			type: 'options' as const,
			noDataExpression: true,
			displayOptions: { show: { resource: [value] } },
			options: operationOptions[value as string],
			default: operationOptions[value as string][0].value,
		})),
		...generatedProperties,
	];
}
