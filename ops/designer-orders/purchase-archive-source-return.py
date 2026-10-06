"""Archive the completed failed-worker source return, using its original verifier."""


def archive_class(A):
    class ArchiveSourceReturn(A.ArchiveReturned):
        names = A.NAMES + tuple('purchase-'+n+'.json' for n in (
            'backup-complete', 'plan', 'worker-create', 'worker-binding', 'worker-dispatch',
            'failed-source-return-intent', 'failed-source-return-worker-removed'))
        archive_name = 'returned-source-20261006-v1'

        def __init__(self, inputs, recovery_factory, source_directory, report):
            owner = self
            def observed_factory(observed, directory, emit):
                class ViewRecovery(recovery_factory):
                    def exists(self, name):
                        filename = 'purchase-'+name+'.json'
                        if filename in owner.names:
                            owner.location(filename)
                            return True
                        return super().exists(name)
                return ViewRecovery(observed, directory, emit)
            super().__init__(inputs, observed_factory, source_directory, report)

    return ArchiveSourceReturn
